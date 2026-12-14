import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * The SMS gateway for fee reminders. There is no real provider (D-037): each message
 * is written to the log and kept in the fee_reminders outbox. SMS_FAKE_FAIL_RATE
 * (0-1, default 0) makes some sends fail, to watch the retries and "Retry failed" work.
 * Tests replace this provider.
 */
@Injectable()
export class SmsSender {
  private readonly logger = new Logger('SMS');
  private readonly failRate: number;

  constructor(config: ConfigService) {
    this.failRate = Number(config.get('SMS_FAKE_FAIL_RATE') ?? 0) || 0;
  }

  async send(to: string, message: string): Promise<void> {
    if (this.failRate > 0 && Math.random() < this.failRate) {
      throw new Error('SMS gateway timed out (simulated)');
    }
    this.logger.log(`to ${to}: ${message}`);
  }
}
