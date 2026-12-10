import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

/** Errors from PostgreSQL / Redis being unreachable (not bugs): answer 503 "try again". */
const UNAVAILABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  '57P01', // admin shutdown
  '53300', // too many connections
]);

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

/**
 * One place that decides what a client sees when something fails.
 * - Our own 4xx errors already carry a plain sentence: passed through.
 * - Validation errors (a list of field rules) become one short sentence; the
 *   details stay in `fields` for developers.
 * - Anything unexpected is logged with its stack and answered with a plain
 *   message. Stack traces, SQL and library text never reach the user.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host
      .switchToHttp()
      .getRequest<{ method: string; url: string }>();

    if (err instanceof HttpException) {
      const status = err.getStatus();
      const body = err.getResponse() as
        string | { message?: string | string[] };
      const raw = typeof body === 'string' ? body : body.message;
      if (status >= 500)
        this.logger.error(
          `${req.method} ${req.url}: ${err.message}`,
          err.stack,
        );
      if (Array.isArray(raw)) {
        return res.status(status).json({
          statusCode: status,
          message:
            'Some details are missing or not valid. Please check and try again.',
          fields: raw,
        });
      }
      return res.status(status).json({
        statusCode: status,
        message:
          status >= 500 && status !== 503 // our 503s say what to do; keep them
            ? 'Something went wrong on our side. Please try again.'
            : (raw ?? err.message),
      });
    }

    const code = codeOf(err);
    if (code && UNAVAILABLE.has(code)) {
      this.logger.warn(
        `${req.method} ${req.url}: dependency unavailable (${code})`,
      );
      return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        statusCode: 503,
        message: 'The service is busy right now. Please try again in a moment.',
      });
    }

    this.logger.error(
      `${req.method} ${req.url}: ${(err as Error)?.message}`,
      (err as Error)?.stack,
    );
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: 500,
      message: 'Something went wrong on our side. Please try again.',
    });
  }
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
