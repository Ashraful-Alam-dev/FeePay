import type { Readable } from 'node:stream';

/** The only CSV layout we accept. fee_plan is the plan's name, e.g. "Standard" (or its full name "Monthly Standard"). */
export const CSV_HEADER = [
  'student_code',
  'name',
  'batch',
  'guardian_phone',
  'fee_plan',
] as const;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Checks the content, not the file name, so a renamed .exe or image is rejected.
 * Only the first 64 KB is read: it must be UTF-8 with no NUL bytes, and the first line
 * must be exactly our header.
 */
export async function checkCsvStart(stream: Readable): Promise<string | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
    total += (chunk as Buffer).length;
    if (total >= 64 * 1024) break;
  }
  stream.destroy();
  const head = Buffer.concat(chunks).subarray(0, 64 * 1024);

  if (head.length === 0) return 'The file is empty';
  if (head.includes(0)) return 'This is a binary file, not a CSV';
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head, {
      stream: true,
    });
  } catch {
    return 'The file is not UTF-8 text';
  }
  const firstLine = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)[0]
    .trim()
    .toLowerCase();
  if (firstLine !== CSV_HEADER.join(',')) {
    return `The first line must be exactly: ${CSV_HEADER.join(',')}`;
  }
  return null;
}
