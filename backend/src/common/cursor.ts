import { BadRequestException } from '@nestjs/common';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Keyset ("cursor") pagination for the new lists (D-034). The cursor is the last row's
 * sort value and id, base64url-encoded, so page 50 costs the same as page 1 and a row
 * inserted meanwhile never shifts a page. Order is always (sort DESC, id DESC).
 */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export function encodeCursor(sortValue: string | Date, id: string): string {
  const v = sortValue instanceof Date ? sortValue.toISOString() : sortValue;
  return Buffer.from(JSON.stringify([v, id])).toString('base64url');
}

export function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(
      Buffer.from(cursor, 'base64url').toString(),
    ) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === 'string' &&
      typeof v[1] === 'string'
    )
      return [v[0], v[1]];
  } catch {
    /* fall through */
  }
  throw new BadRequestException('Invalid cursor');
}

/** WHERE (sort, id) < (cursorSort, cursorId), or nothing for the first page. */
export function afterCursor(
  sortCol: AnyColumn | SQL,
  idCol: AnyColumn,
  cursor: string | undefined,
  cast: 'timestamptz' | 'date' | 'text' = 'timestamptz',
): SQL | undefined {
  if (!cursor) return undefined;
  const [v, id] = decodeCursor(cursor);
  return sql`(${sortCol}, ${idCol}) < (${sql.raw(`'${v.replace(/'/g, "''")}'::${cast}`)}, ${id}::uuid)`;
}

/** Fetch limit + 1 rows, then call this: it trims and builds nextCursor. */
export function toPage<T extends { id: string }>(
  rows: T[],
  limit: number,
  sortOf: (row: T) => string | Date,
): Page<T> {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: more && last ? encodeCursor(sortOf(last), last.id) : null,
  };
}
