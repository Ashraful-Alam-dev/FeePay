import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import Redis from 'ioredis';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';

type Check = 'up' | 'down';

@Injectable()
export class HealthService implements OnApplicationShutdown {
  private readonly logger = new Logger(HealthService.name);
  private readonly redis: Redis;

  constructor(
    @Inject(DB) private readonly db: Db,
    config: ConfigService,
  ) {
    // The API's Redis connection fails fast (no retry queue, short timeout), so a
    // health check or a job add answers instead of hanging.
    this.redis = new Redis(config.getOrThrow<string>('REDIS_URL'), {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis: ${err.message}`));
  }

  async check(): Promise<{ status: 'ok' | 'error'; db: Check; redis: Check }> {
    const [db, redis] = await Promise.all([this.checkDb(), this.checkRedis()]);
    const status = db === 'up' && redis === 'up' ? 'ok' : 'error';
    this.logger.log(`health: db=${db} redis=${redis}`);
    return { status, db, redis };
  }

  private async checkDb(): Promise<Check> {
    try {
      await this.db.execute(sql`select 1`);
      return 'up';
    } catch (err) {
      this.logger.warn(`PostgreSQL: ${(err as Error).message}`);
      return 'down';
    }
  }

  private async checkRedis(): Promise<Check> {
    try {
      if (this.redis.status === 'wait' || this.redis.status === 'end') {
        await this.redis.connect();
      }
      return (await this.redis.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async onApplicationShutdown() {
    this.redis.disconnect();
  }
}
