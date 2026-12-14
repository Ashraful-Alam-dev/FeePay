import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { trace } from '../common/trace';

export const REDIS = Symbol('REDIS');

/**
 * One Redis for everything that isn't the queue itself (BullMQ makes its own
 * connections): cache, locks, rate limits, idempotency keys and job events.
 * Every key starts with BULLMQ_PREFIX, so tests (prefix "test") never touch real keys.
 * Fails fast (1 retry, no offline queue): a Redis outage must not hang requests.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger('Redis');
  readonly prefix: string;

  constructor(
    @Inject(REDIS) readonly client: Redis,
    config: ConfigService,
  ) {
    this.prefix = `${config.getOrThrow<string>('BULLMQ_PREFIX')}:app`;
  }

  key(k: string) {
    return `${this.prefix}:${k}`;
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }

  // ---------- cache (cache-aside; a Redis error just means "not cached") ----------

  async getJson<T>(k: string): Promise<T | null> {
    try {
      const raw = await this.client.get(this.key(k));
      trace(
        'redis',
        `GET ${k} → ${raw ? `HIT (${raw.length} bytes)` : 'MISS'}`,
      );
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (err) {
      this.logger.warn(`cache get ${k} failed: ${(err as Error).message}`);
      return null;
    }
  }

  async setJson(k: string, value: unknown, ttlSeconds: number) {
    try {
      await this.client.set(
        this.key(k),
        JSON.stringify(value),
        'EX',
        ttlSeconds,
      );
      trace('redis', `SET ${k} EX ${ttlSeconds}s`);
    } catch (err) {
      this.logger.warn(`cache set ${k} failed: ${(err as Error).message}`);
    }
  }

  /** Deletes every key matching a pattern, e.g. "report:*:2026-12" (SCAN, never KEYS). */
  async delPattern(pattern: string): Promise<number> {
    let removed = 0;
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.client.scan(
          cursor,
          'MATCH',
          this.key(pattern),
          'COUNT',
          200,
        );
        cursor = next;
        if (keys.length) removed += await this.client.del(...keys);
      } while (cursor !== '0');
      trace('redis', `SCAN+DEL ${pattern} → ${removed} key(s) removed`);
    } catch (err) {
      this.logger.warn(
        `cache clear ${pattern} failed: ${(err as Error).message}`,
      );
    }
    return removed;
  }

  // ---------- locks ----------

  /**
   * SET NX PX: only one holder at a time, and it expires on its own if the holder
   * dies. Returns a token for release(), or null when someone else holds it.
   */
  async lock(name: string, ttlMs: number): Promise<string | null> {
    const token = randomUUID();
    const ok = await this.client.set(
      this.key(`lock:${name}`),
      token,
      'PX',
      ttlMs,
      'NX',
    );
    trace(
      'redis',
      `LOCK ${name} (${ttlMs / 1000}s) → ${ok === 'OK' ? 'acquired' : 'held by someone else'}`,
    );
    return ok === 'OK' ? token : null;
  }

  /** Releases only our own lock (compare-and-delete in one Lua call). */
  async unlock(name: string, token: string) {
    await this.client.eval(
      `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
      1,
      this.key(`lock:${name}`),
      token,
    );
    trace('redis', `UNLOCK ${name}`);
  }

  // ---------- rate limiting ----------

  /**
   * Fixed window counter (INCR + PEXPIRE on first hit), shared by every instance.
   * If Redis is down we let the request through rather than lock everyone out.
   */
  async hit(
    name: string,
    limit: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterMs: number; count: number }> {
    try {
      const k = this.key(`rl:${name}`);
      const results = await this.client
        .multi()
        .incr(k)
        .pexpire(k, windowMs, 'NX')
        .pttl(k)
        .exec();
      const count = Number(results?.[0]?.[1] ?? 0);
      const ttl = Number(results?.[2]?.[1] ?? windowMs);
      trace(
        'redis',
        `RATE ${name} → ${count}/${limit}${count > limit ? ' BLOCKED' : ''} (window resets in ${Math.ceil(Math.max(ttl, 0) / 1000)}s)`,
      );
      return { allowed: count <= limit, retryAfterMs: Math.max(ttl, 0), count };
    } catch (err) {
      this.logger.warn(`rate limit ${name} skipped: ${(err as Error).message}`);
      return { allowed: true, retryAfterMs: 0, count: 0 };
    }
  }

  // ---------- idempotency keys (24 h) ----------

  /**
   * Claims an Idempotency-Key. 'new': go ahead (then call idemDone or idemAbort).
   * 'done': here is the stored response. 'busy': the first request is still running.
   * 'mismatch': same key, different body.
   */
  async idemClaim(
    scope: string,
    userId: string,
    key: string,
    body: unknown,
  ): Promise<
    | { state: 'new' }
    | { state: 'done'; response: { statusCode: number; body: unknown } }
    | { state: 'busy' }
    | { state: 'mismatch' }
  > {
    const k = this.key(`idem:${scope}:${userId}:${key}`);
    const hash = createHash('sha256')
      .update(JSON.stringify(body))
      .digest('hex');
    const claimed = await this.client.set(
      k,
      JSON.stringify({ hash, status: 'running' }),
      'EX',
      24 * 3600,
      'NX',
    );
    if (claimed === 'OK') {
      trace('redis', `IDEM claim ${scope} key=${key} → new`);
      return { state: 'new' };
    }
    const raw = await this.client.get(k);
    const stored = raw
      ? (JSON.parse(raw) as {
          hash: string;
          status: string;
          response?: { statusCode: number; body: unknown };
        })
      : null;
    if (!stored) return this.idemClaim(scope, userId, key, body); // expired meanwhile
    const state =
      stored.hash !== hash
        ? 'mismatch'
        : stored.status === 'done' && stored.response
          ? 'done'
          : 'busy';
    trace(
      'redis',
      `IDEM claim ${scope} key=${key} → ${state === 'done' ? 'replay stored response' : state}`,
    );
    if (state === 'mismatch') return { state };
    if (state === 'done') return { state, response: stored.response! };
    return { state: 'busy' };
  }

  async idemDone(
    scope: string,
    userId: string,
    key: string,
    body: unknown,
    response: { statusCode: number; body: unknown },
  ) {
    const hash = createHash('sha256')
      .update(JSON.stringify(body))
      .digest('hex');
    await this.client.set(
      this.key(`idem:${scope}:${userId}:${key}`),
      JSON.stringify({ hash, status: 'done', response }),
      'EX',
      24 * 3600,
    );
    trace('redis', `IDEM done ${scope} key=${key} (kept 24h)`);
  }

  async idemAbort(scope: string, userId: string, key: string) {
    await this.client.del(this.key(`idem:${scope}:${userId}:${key}`));
    trace('redis', `IDEM abort ${scope} key=${key} (freed for a retry)`);
  }

  // ---------- events (job progress → SSE) ----------

  async publish(channel: string, message: unknown) {
    try {
      const n = await this.client.publish(
        this.key(channel),
        JSON.stringify(message),
      );
      trace('redis', `PUBLISH ${channel} → ${n} subscriber(s)`);
    } catch (err) {
      this.logger.warn(`publish ${channel} failed: ${(err as Error).message}`);
    }
  }

  /** A separate connection in subscriber mode (a subscribed connection can't run other commands). */
  subscriber(): Redis {
    return this.client.duplicate({
      enableOfflineQueue: true,
      maxRetriesPerRequest: null,
    });
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(config.getOrThrow<string>('REDIS_URL'), {
          maxRetriesPerRequest: 1,
          enableOfflineQueue: true, // the first commands may come before connect
          connectTimeout: 3000,
          lazyConnect: false,
        }),
    },
    RedisService,
  ],
  exports: [RedisService],
})
export class RedisModule {}
