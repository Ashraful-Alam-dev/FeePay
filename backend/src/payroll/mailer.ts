import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';

export interface Mail {
  to: { email: string; name: string };
  subject: string;
  html: string;
  attachment?: { name: string; content: Buffer };
}

/**
 * Payslip email through Brevo's transactional API (D-038). The key comes only from
 * BREVO_API_KEY in the environment. Without it (or a sender address) a send fails at
 * once with a clear message and no retries; a network error or 5xx/429 is retried.
 * Tests replace this provider.
 */
@Injectable()
export class Mailer {
  private readonly logger = new Logger('Mail');

  constructor(private readonly config: ConfigService) {}

  async send(mail: Mail): Promise<{ messageId: string | null }> {
    const key = this.config.get<string>('BREVO_API_KEY');
    const from = this.config.get<string>('MAIL_FROM_EMAIL');
    if (!key || !from) {
      throw new UnrecoverableError(
        'Email is not set up: add BREVO_API_KEY and MAIL_FROM_EMAIL to backend/.env, restart, then retry.',
      );
    }
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': key,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: from,
          name: this.config.get<string>('MAIL_FROM_NAME') ?? 'FeePay',
        },
        to: [mail.to],
        subject: mail.subject,
        htmlContent: mail.html,
        ...(mail.attachment
          ? {
              attachment: [
                {
                  name: mail.attachment.name,
                  content: mail.attachment.content.toString('base64'),
                },
              ],
            }
          : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => null)) as {
      messageId?: string;
      message?: string;
    } | null;
    if (!res.ok) {
      const why = `Brevo answered ${res.status}: ${body?.message ?? res.statusText}`;
      // 4xx other than 429 will not get better by retrying (bad key, bad address).
      if (res.status >= 400 && res.status < 500 && res.status !== 429)
        throw new UnrecoverableError(why);
      throw new Error(why);
    }
    this.logger.log(
      `payslip sent to ${mail.to.email} (${body?.messageId ?? 'no id'})`,
    );
    return { messageId: body?.messageId ?? null };
  }
}
