import { Injectable } from '@nestjs/common';
import type { Db } from '../db/client';
import { ledgerEntries } from '../db/schema';

/** A transaction handle from db.transaction(async (tx) => ...). */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Writes one ledger row inside the caller's transaction.
 * A separate provider so a test can replace it with one that fails,
 * proving the payment transaction rolls back completely (C3).
 */
@Injectable()
export class LedgerWriter {
  async write(tx: Tx, entry: typeof ledgerEntries.$inferInsert): Promise<void> {
    await tx.insert(ledgerEntries).values(entry);
  }
}
