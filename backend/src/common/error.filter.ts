import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { actorName, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';

// PostgreSQL or Redis can't be reached. Not a bug, so we answer 503 "try again".
const UNAVAILABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  '57P01', // admin shutdown
  '53300', // too many connections
]);

const GENERIC = 'Something went wrong on our side. Please try again.';
const BUSY = 'The service is busy right now. Please try again in a moment.';

// What the person was trying to do, keyed by "METHOD /route".
const ACTIONS: Record<string, string> = {
  'POST /api/auth/login': 'sign in',
  'POST /api/students': 'add a student',
  'PATCH /api/students/:id': 'edit a student',
  'POST /api/students/:id/deactivate': 'deactivate a student',
  'POST /api/students/:id/activate': 'activate a student',
  'GET /api/students': 'view the student list',
  'GET /api/students/:id': 'open a student',
  'GET /api/students/:id/invoices': "view a student's invoices",
  'GET /api/students/:id/ledger': "view a student's ledger",
  'POST /api/invoices/generate': 'create the monthly tuition invoices',
  'POST /api/invoices': 'add an invoice',
  'POST /api/payments': 'record a payment',
  'POST /api/payments/read-proof': 'read a payment screenshot',
  'POST /api/imports/sign': 'upload a student list',
  'POST /api/imports': 'start a student import',
  'POST /api/job-runs/:name/run': 'run a scheduled job',
  'GET /api/imports': 'view imports',
  'GET /api/dashboard': 'view the dashboard',
  'GET /api/reports/statement': 'download the summary report',
  'GET /api/audit': 'view the audit log',
  'GET /api/staff/performance': 'view staff performance',
  'GET /api/staff/me': 'open their collections page',
  'POST /api/staff/reminders/:studentId': 'send a guardian a reminder',
  'POST /api/payments/:id/refund': 'refund a payment',
  'POST /api/payments/:id/void': 'void a payment',
};

function codeOf(err: unknown): string | undefined {
  for (
    let e = err as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (typeof e.code === 'string') return e.code;
  }
  return undefined;
}

// Decides what the client sees when something fails, and notes it in the audit log.
// People only get a plain sentence, never stack traces, SQL or library text.
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(private readonly audit?: AuditService) {}

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const { status, body } = this.toResponse(err, req);
    res.status(status).json(body);
    this.remember(req, status, body);
  }

  private toResponse(
    err: unknown,
    req: Request,
  ): { status: number; body: Record<string, unknown> } {
    if (err instanceof HttpException) {
      const status = err.getStatus();
      const raw = err.getResponse() as string | { message?: string | string[] };
      const message = typeof raw === 'string' ? raw : raw.message;
      if (status >= 500) {
        this.logger.error(
          `${req.method} ${req.url}: ${err.message}`,
          err.stack,
        );
      }
      // Validation errors come as a list of field rules. Show one sentence and
      // keep the list in `fields` for whoever debugs it.
      if (Array.isArray(message)) {
        return {
          status,
          body: {
            statusCode: status,
            message: `Some details are missing or not valid: ${message[0]}.`,
            fields: message,
          },
        };
      }
      return {
        status,
        body: { statusCode: status, message: plain(status, message) },
      };
    }

    const code = codeOf(err);
    // A database rule (CHECK or trigger) refused a change that would break the books,
    // e.g. two refunds at the same moment that together exceed the payment.
    if (code === '23514') {
      this.logger.warn(`${req.method} ${req.url}: refused by a database rule`);
      return {
        status: HttpStatus.CONFLICT,
        body: {
          statusCode: 409,
          message:
            'This change would make the records inconsistent, so it was not saved. Refresh and try again.',
        },
      };
    }
    if (code && UNAVAILABLE.has(code)) {
      this.logger.warn(`${req.method} ${req.url}: dependency down (${code})`);
      return { status: 503, body: { statusCode: 503, message: BUSY } };
    }

    this.logger.error(
      `${req.method} ${req.url}: ${(err as Error)?.message}`,
      (err as Error)?.stack,
    );
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { statusCode: 500, message: GENERIC },
    };
  }

  private remember(
    req: Request & { user?: AuthUser },
    status: number,
    body: Record<string, unknown>,
  ) {
    if (!this.audit) return;
    const route = (req.route as { path?: string } | undefined)?.path;
    const key = `${req.method} ${route ?? ''}`;
    // An expired session on a normal page is routine (the web app renews it), so skip those.
    if (status === 401 && key !== 'POST /api/auth/login') return;

    const reason = String(body.message).replace(/\.$/, '');
    let message: string;
    if (key === 'POST /api/auth/login') {
      const email = (req.body as { email?: unknown } | undefined)?.email;
      message = `Sign-in failed${typeof email === 'string' ? ` for ${email.slice(0, 100)}` : ''}: ${reason}`;
    } else {
      const what =
        ACTIONS[key] ??
        (route ? 'use the app' : 'open a page that does not exist');
      const who = req.user
        ? actorName(req.user)
        : 'Someone who was not signed in';
      message = `${who} tried to ${what}, but it failed: ${reason}`;
    }

    void this.audit.record({
      actor: req.user ?? 'visitor',
      action: route ? `request.${req.method.toLowerCase()}` : 'request.unknown',
      outcome: 'failed',
      message,
      targetId: (req.params as Record<string, string> | undefined)?.id ?? null,
      ip: req.ip,
    });
  }
}

/** Turns Nest's built-in English ("Forbidden resource", "Cannot GET /x") into plain sentences. */
function plain(status: number, message: string | undefined): string {
  if (status >= 500) return status === 503 && message ? message : GENERIC;
  if (status === 403 && (!message || message === 'Forbidden resource'))
    return 'Only an admin can do this.';
  if (status === 404 && (!message || message.startsWith('Cannot ')))
    return 'That page or action does not exist.';
  if (status === 429 && (!message || message.startsWith('ThrottlerException')))
    return 'Too many attempts. Please wait a moment and try again.';
  if (status === 413) return 'That file is too large.';
  return message || GENERIC;
}

/** A stray promise or event error is logged; the process keeps serving instead of crashing. */
export function keepAliveOnStrayErrors(name: string) {
  const logger = new Logger(name);
  process.on('unhandledRejection', (reason) =>
    logger.error(
      `Unhandled rejection: ${String((reason as Error)?.stack ?? reason)}`,
    ),
  );
  process.on('uncaughtException', (err) =>
    logger.error(`Uncaught exception: ${err.stack ?? err.message}`),
  );
}
