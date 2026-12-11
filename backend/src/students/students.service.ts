import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, eq, or, SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { feePlans, students } from '../db/schema';

export interface StudentInput {
  studentCode: string;
  name: string;
  batch: string;
  guardianPhone: string;
  feePlanId: string;
}

/** Escape % and _ so a search for "50%" is literal, not a wildcard. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class StudentsService {
  private readonly logger = new Logger(StudentsService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  // Batch scoping lives in the WHERE clause: a staff user's batch is part of every
  // query, so a missed check in a controller or the UI still can't leak other batches.
  private scope(batch: string | null): SQL | undefined {
    return batch === null ? undefined : eq(students.batch, batch);
  }

  async list(
    batch: string | null,
    q: string | undefined,
    page: number,
    pageSize: number,
  ) {
    const term = q?.trim();
    // Prefix search, case-insensitive ("raf" finds "Rafi", "s-00" finds "S-0012").
    // Written as lower(col) LIKE 'x%' so the lower(...) text_pattern_ops indexes can be used.
    const pattern = `${escapeLike(term ?? '').toLowerCase()}%`;
    const search = term
      ? or(
          sql`lower(${students.studentCode}) LIKE ${pattern}`,
          sql`lower(${students.name}) LIKE ${pattern}`,
        )
      : undefined;
    const where = and(this.scope(batch), search);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: students.id,
          studentCode: students.studentCode,
          name: students.name,
          batch: students.batch,
          guardianPhone: students.guardianPhone,
          status: students.status,
          feePlan: feePlans.name,
        })
        .from(students)
        .innerJoin(feePlans, eq(feePlans.id, students.feePlanId))
        .where(where)
        .orderBy(asc(students.name), asc(students.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(students).where(where),
    ]);
    this.logger.log(
      `list batch=${batch ?? 'all'} q="${term ?? ''}" page=${page} → ${items.length}/${total}`,
    );
    return { items, total, page, pageSize };
  }

  // Another batch's student gets a 404, so staff can't even tell it exists.
  async get(batch: string | null, id: string) {
    const [row] = await this.db
      .select({
        id: students.id,
        studentCode: students.studentCode,
        name: students.name,
        batch: students.batch,
        guardianPhone: students.guardianPhone,
        status: students.status,
        feePlanId: students.feePlanId,
        feePlan: feePlans.name,
        feeAmount: feePlans.amount,
      })
      .from(students)
      .innerJoin(feePlans, eq(feePlans.id, students.feePlanId))
      .where(and(eq(students.id, id), this.scope(batch)));
    if (!row) throw new NotFoundException('Student not found');
    return row;
  }

  async create(input: StudentInput) {
    try {
      const [row] = await this.db.insert(students).values(input).returning();
      this.logger.log(`created student ${row.studentCode}`);
      return row;
    } catch (err) {
      if ((err as { cause?: { code?: string } }).cause?.code === '23505') {
        throw new ConflictException(
          `Student code ${input.studentCode} already exists`,
        );
      }
      throw err;
    }
  }

  async update(id: string, input: Partial<StudentInput>) {
    const [row] = await this.db
      .update(students)
      .set(input)
      .where(eq(students.id, id))
      .returning();
    if (!row) throw new NotFoundException('Student not found');
    return row;
  }

  /** Inactive students keep their history but get no new monthly invoices. */
  async setStatus(id: string, status: 'active' | 'inactive') {
    const [row] = await this.db
      .update(students)
      .set({ status })
      .where(eq(students.id, id))
      .returning();
    if (!row) throw new NotFoundException('Student not found');
    this.logger.log(`student ${row.studentCode} is now ${status}`);
    return row;
  }

  feePlans() {
    return this.db.select().from(feePlans).orderBy(asc(feePlans.amount));
  }
}
