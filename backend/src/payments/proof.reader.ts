import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createWorker, type Worker } from 'tesseract.js';

export interface ProofFields {
  trxId: string | null;
  amount: string | null;
  method: 'bkash' | 'nagad' | 'bank';
  text: string;
}

/**
 * Reads a payment screenshot with local OCR (tesseract.js, no outside API key)
 * and pulls out the transaction ID, the amount and the method.
 * The OCR engine starts on first use and is reused afterwards.
 */
@Injectable()
export class ProofReader implements OnModuleDestroy {
  private readonly logger = new Logger(ProofReader.name);
  private worker?: Promise<Worker>;

  async read(image: Buffer): Promise<ProofFields> {
    this.worker ??= createWorker('eng');
    const {
      data: { text },
    } = await (await this.worker).recognize(image);
    this.logger.log(`proof OCR read ${text.length} characters`);
    return parseProof(text);
  }

  async onModuleDestroy() {
    if (this.worker) await (await this.worker).terminate();
  }
}

/** Pure text parsing, kept separate so it can be unit tested without OCR. */
export function parseProof(text: string): ProofFields {
  const flat = text.replace(/\r/g, '');
  const trx =
    /(?:trx\s*id|txn\s*id|transaction\s*(?:id|no\.?|number)|trxid)\s*[:#.\-]?\s*([A-Z0-9]{8,20})/i.exec(
      flat,
    );
  const amt =
    /(?:amount|total|tk\.?|bdt|৳)\s*[:\-]?\s*(?:tk\.?|bdt|৳)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(
      flat,
    );
  const lower = flat.toLowerCase();
  const method = lower.includes('nagad')
    ? 'nagad'
    : lower.includes('bkash')
      ? 'bkash'
      : 'bank';
  const amount = amt ? amt[1].replace(/,/g, '') : null;
  return {
    trxId: trx ? trx[1].toUpperCase() : null,
    amount: amount && /^\d{1,10}(\.\d{1,2})?$/.test(amount) ? amount : null,
    method,
    text: flat.trim(),
  };
}
