import { getQueueToken } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { ALL_QUEUES } from '../queue/queue.config';

const STATES = [
  'active',
  'waiting',
  'prioritized',
  'delayed',
  'failed',
  'completed',
] as const;

/** The admin's queue page: what is in each BullMQ queue right now. */
@Injectable()
export class QueuesService {
  constructor(private readonly moduleRef: ModuleRef) {}

  overview() {
    return Promise.all(ALL_QUEUES.map((name) => this.one(name)));
  }

  private async one(name: string) {
    const queue = this.moduleRef.get<Queue>(getQueueToken(name), {
      strict: false,
    });
    const [counts, paused, recent] = await Promise.all([
      queue.getJobCounts(
        'waiting',
        'active',
        'delayed',
        'prioritized',
        'completed',
        'failed',
      ),
      queue.isPaused(),
      queue.getJobs([...STATES], 0, 24),
    ]);
    const jobs = await Promise.all(
      recent.filter(Boolean).map(async (j) => ({
        id: j.id,
        name: j.name,
        state: await j.getState(),
        attemptsMade: j.attemptsMade,
        attempts: j.opts.attempts ?? 1,
        addedAt: j.timestamp,
        runAt: j.timestamp + (j.opts.delay ?? 0),
        processedOn: j.processedOn ?? null,
        finishedOn: j.finishedOn ?? null,
        failedReason: j.failedReason || null,
        label: describe(j.data as Record<string, unknown>),
      })),
    );
    jobs.sort(
      (a, b) => (b.processedOn ?? b.addedAt) - (a.processedOn ?? a.addedAt),
    );
    return { name, paused, counts, jobs };
  }
}

/** A short human label from a BullMQ payload ("Rafi Ahmed", "2026-12"). */
function describe(data: Record<string, unknown>): string {
  for (const k of ['label', 'name', 'period', 'month', 'today', 'fileId']) {
    if (typeof data?.[k] === 'string') return data[k];
  }
  return '';
}
