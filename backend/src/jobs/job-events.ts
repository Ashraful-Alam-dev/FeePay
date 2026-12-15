import {
  Injectable,
  MessageEvent,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { filter, map, Observable, Subject } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { trace } from '../common/trace';
import { notifications } from '../db/schema';
import { RedisService } from '../redis/redis.service';
import { canSeeJob, canSeeNotification } from './job-visibility';
import { JOB_EVENTS, type JobRow } from './jobs.service';

type JobEvent =
  | { kind: 'job'; job: JobRow }
  | { kind: 'notification'; notification: typeof notifications.$inferSelect };

const PING_MS = 25_000;

/**
 * One Redis subscriber per api process, fanned out to every open SSE stream.
 * The worker publishes on `jobs:events` whenever a job or notification changes.
 */
@Injectable()
export class JobEvents implements OnModuleInit, OnModuleDestroy {
  private readonly stream = new Subject<JobEvent>();
  private sub?: Redis;

  constructor(private readonly redis: RedisService) {}

  async onModuleInit() {
    this.sub = this.redis.subscriber();
    this.sub.on('message', (_channel, raw: string) => {
      try {
        this.stream.next(JSON.parse(raw) as JobEvent);
      } catch {
        /* ignore a malformed message */
      }
    });
    await this.sub.subscribe(this.redis.key(JOB_EVENTS)).catch(() => undefined);
    trace('redis', `SUBSCRIBE ${JOB_EVENTS} (job progress → SSE streams)`);
  }

  async onModuleDestroy() {
    this.stream.complete();
    await this.sub?.quit().catch(() => undefined);
  }

  /**
   * The events this user may see, plus a ping every 25 s so proxies keep an idle
   * connection open. The browser falls back to polling if the stream drops.
   */
  forUser(user: AuthUser): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      trace('sse', `${user.email} opened the job event stream`);
      const live = this.stream
        .pipe(
          filter((e) =>
            e.kind === 'job'
              ? canSeeJob(user, e.job)
              : canSeeNotification(user, e.notification),
          ),
          map((e) => ({ type: e.kind, data: e }) as MessageEvent),
        )
        .subscribe(subscriber);
      const ping = setInterval(
        () => subscriber.next({ type: 'ping', data: '' } as MessageEvent),
        PING_MS,
      );
      return () => {
        trace('sse', `${user.email} closed the job event stream`);
        clearInterval(ping);
        live.unsubscribe();
      };
    });
  }
}
