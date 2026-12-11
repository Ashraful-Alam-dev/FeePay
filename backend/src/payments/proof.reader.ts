import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';

export interface ProofFields {
  trxId: string | null;
  amount: string | null;
  method: 'bkash' | 'nagad' | 'bank';
  text: string;
}

// Reads a payment screenshot with local OCR (tesseract.js, no outside API key) and
// pulls out the transaction ID, amount and method. The engine starts on first use.
@Injectable()
export class ProofReader implements OnModuleDestroy {
  private readonly logger = new Logger(ProofReader.name);
  private worker?: Promise<Worker>;

  async read(image: Buffer): Promise<ProofFields> {
    this.worker ??= createWorker('eng');
    const {
      data: { text },
    } = await (await this.worker).recognize(await prepare(image));
    this.logger.log(`proof OCR read ${text.length} characters`);
    return parseProof(text);
  }

  async onModuleDestroy() {
    if (this.worker) await (await this.worker).terminate();
  }
}

/**
 * Phone screenshots are small (often under 400 px wide) and Tesseract misreads small
 * text ("3" as "B", "310.00" as "31000"). Scaling up to ~1200 px wide, in grayscale,
 * with normalized contrast and a light sharpen fixes most of that.
 */
async function prepare(image: Buffer): Promise<Buffer> {
  try {
    const { width = 0 } = await sharp(image).metadata();
    const scale = width > 0 && width < 1200 ? Math.min(4, 1200 / width) : 1;
    return await sharp(image)
      .rotate() // respect EXIF orientation from phone cameras
      .resize({
        width: Math.round(width * scale) || undefined,
        kernel: 'lanczos3',
      })
      .grayscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();
  } catch {
    return image; // not something sharp can read: let Tesseract try the original
  }
}

// ---------- parsing (pure, unit tested without OCR) ----------

const CURRENCY = String.raw`(?:৳|\$|tk\.?|bdt)`;
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const TRX_LABEL =
  /(?:trx\s*id|txn\s*id|trxid|transaction\s*(?:id|no\.?|number))/i;
const AMOUNT_LABEL = /(?:amount|total|^\s*tk\b|^\s*bdt\b)/i;

/** "1,300.50" → "1300.50", "300,00" (comma read for a dot) → "300.00". */
function toAmount(raw: string): string | null {
  let s = raw.trim();
  if (/^\d+,\d{2}$/.test(s)) s = s.replace(',', '.');
  s = s.replace(/,/g, '');
  return /^\d{1,10}(\.\d{1,2})?$/.test(s) && Number(s) > 0 ? s : null;
}

const cents = (s: string) => Math.round(Number(s) * 100);

/** A TrxID looks like CLQ2HMI3MU: 8-12 capitals and digits, with at least one of each. */
function trxCandidates(line: string): string[] {
  return (line.match(/\b[A-Z0-9]{8,12}\b/g) ?? []).filter(
    (t) => /[A-Z]/.test(t) && /\d/.test(t),
  );
}

function findTrxId(lines: string[]): string | null {
  for (const [i, line] of lines.entries()) {
    const m = TRX_LABEL.exec(line);
    if (!m) continue;
    // Same line: "TrxID: 9BX7K2LQ4M" (any case).
    const after = line.slice(m.index + m[0].length);
    const same = /^\s*[:#.\-]?\s*([A-Za-z0-9]{8,12})\b/.exec(after);
    if (same && /[a-z]/i.test(same[1]) && /\d/.test(same[1]))
      return same[1].toUpperCase();
    // Two-column apps (bKash): the label row is followed by a value row.
    for (const next of lines.slice(i + 1, i + 3)) {
      const c = trxCandidates(next);
      if (c.length) return c[0];
    }
  }
  return null;
}

/** First money value on a line, e.g. "$310.00 *******" → "310.00". */
function firstMoney(line: string): string | null {
  const m = new RegExp(
    String.raw`(?:^|[^\d])${CURRENCY}?\s*(${NUMBER})(?!\d)`,
    'i',
  ).exec(line);
  return m ? toAmount(m[1]) : null;
}

function findTotal(lines: string[]): string | null {
  for (const [i, line] of lines.entries()) {
    const m = AMOUNT_LABEL.exec(line);
    if (!m) continue;
    const same = firstMoney(line.slice(m.index + m[0].length));
    if (same) return same;
    const next = lines[i + 1] ? firstMoney(lines[i + 1]) : null;
    if (next) return next;
  }
  return null;
}

/**
 * bKash shows "Total ৳310.00" and below it "৳300.00 + ৳10.00": the amount sent plus
 * the bKash charge. The institute receives the first part, so that is the payment.
 * OCR sometimes reads ৳ as a digit ("5300.00"); the total tells us which reading is right.
 */
function findBreakdown(text: string, total: string | null): string | null {
  const m = new RegExp(
    String.raw`(${CURRENCY})?\s*(${NUMBER})\s*\+\s*(${CURRENCY})?\s*(${NUMBER})`,
    'i',
  ).exec(text);
  if (!m) return null;
  const readings = (sym: string | undefined, raw: string) => {
    const out = [raw];
    if (!sym && raw.length > 1) out.push(raw.slice(1)); // first char may be a misread ৳
    return out.map(toAmount).filter((x): x is string => x !== null);
  };
  const as = readings(m[1], m[2]);
  const bs = readings(m[3], m[4]);
  if (total) {
    for (const a of as)
      for (const b of bs) if (cents(a) + cents(b) === cents(total)) return a;
  }
  return as[0] ?? null;
}

export function parseProof(text: string): ProofFields {
  const flat = text.replace(/\r/g, '');
  const lines = flat.split('\n').filter((l) => l.trim());
  const lower = flat.toLowerCase();
  const method = lower.includes('nagad')
    ? 'nagad'
    : lower.includes('bkash')
      ? 'bkash'
      : 'bank';
  const total = findTotal(lines);
  return {
    trxId: findTrxId(lines),
    amount: findBreakdown(flat, total) ?? total,
    method,
    text: flat.trim(),
  };
}
