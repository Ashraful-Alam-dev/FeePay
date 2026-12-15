import { Injectable } from '@nestjs/common';
import type { JobRow } from './jobs.service';

export type RetryHandler = (job: JobRow, refs: string[]) => Promise<void>;

/**
 * Each feature registers how to re-run its failed items ("Retry failed items").
 * A job type without a handler can't be retried from the UI.
 */
@Injectable()
export class JobRetryRegistry {
  private readonly handlers = new Map<string, RetryHandler>();

  register(type: string, fn: RetryHandler) {
    this.handlers.set(type, fn);
  }

  get(type: string) {
    return this.handlers.get(type);
  }
}
