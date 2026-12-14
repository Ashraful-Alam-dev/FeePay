import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, count, desc, eq, sql, SQL } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { auditLog } from '../db/schema';
import type { Tx } from '../payments/ledger.writer';

/** 'visitor' is someone who isn't signed in, e.g. a failed sign-in. */
export type Actor = AuthUser | 'system' | 'visitor';

export interface AuditEntry {
  actor: Actor;
  action: string;
  message: string;
  outcome?: 'success' | 'failed';
  targetId?: string | null;
  entity?: string | null; // expense, payment, employee, payroll_run, refund...
  before?: Record<string, unknown> | null; // only the fields that changed
  after?: Record<string, unknown> | null;
  ip?: string | null;
}

/** Keeps only the keys whose value differs, so the log shows exactly what changed. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k] ?? null;
      a[k] = after[k] ?? null;
    }
  }
  return { before: b, after: a };
}

/** "staff.a@feepay.com" → "Staff A", "admin@feepay.com" → "Admin", "rafi.khan@x" → "Rafi Khan". */
export function personName(email: string): string {
  return email
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

// People appear by name in sentences: "... recorded by Staff A".
export function actorName(actor: Actor | null | undefined): string {
  if (!actor || actor === 'system') return 'System';
  if (actor === 'visitor') return 'Visitor';
  return personName(actor.email);
}

/** "12500.5" → "12,500.50 BDT" */
export function bdt(amount: string): string {
  const [int, frac = ''] = amount.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${amount.startsWith('-') ? '-' : ''}${grouped}.${frac.padEnd(2, '0').slice(0, 2)} BDT`;
}

/** "2026-12-01" → "December 2026" */
export function monthName(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * With a tx, the audit row commits or rolls back with the work. Without one it's
   * best effort: a failed write gets logged but never breaks what the user just did.
   */
  async record(entry: AuditEntry, tx?: Tx): Promise<void> {
    const row = {
      actorId: typeof entry.actor === 'string' ? null : entry.actor.id,
      actor: actorName(entry.actor),
      action: entry.action,
      outcome: entry.outcome ?? 'success',
      message: entry.message,
      targetId: entry.targetId ?? null,
      entity: entry.entity ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      ip: entry.ip ?? null,
    } as const;
    if (tx) {
      await tx.insert(auditLog).values(row);
      return;
    }
    try {
      await this.db.insert(auditLog).values(row);
    } catch (err) {
      this.logger.warn(
        `could not save audit entry "${entry.message}": ${(err as Error).message}`,
      );
    }
  }

  async list(opts: {
    outcome?: 'success' | 'failed';
    q?: string;
    entity?: string;
    page: number;
    pageSize: number;
  }) {
    const term = opts.q?.trim();
    // The log is small, so a plain ILIKE scan is fine here.
    const search: SQL | undefined = term
      ? sql`${auditLog.message} ILIKE ${`%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`
      : undefined;
    const where = and(
      opts.outcome ? eq(auditLog.outcome, opts.outcome) : undefined,
      opts.entity ? eq(auditLog.entity, opts.entity) : undefined,
      search,
    );
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: auditLog.id,
          createdAt: auditLog.createdAt,
          actor: auditLog.actor,
          action: auditLog.action,
          outcome: auditLog.outcome,
          message: auditLog.message,
          entity: auditLog.entity,
          before: auditLog.before,
          after: auditLog.after,
        })
        .from(auditLog)
        .where(where)
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(opts.pageSize)
        .offset((opts.page - 1) * opts.pageSize),
      this.db.select({ total: count() }).from(auditLog).where(where),
    ]);
    return { items, total, page: opts.page, pageSize: opts.pageSize };
  }
}
