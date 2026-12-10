import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { ErrorFilter } from './common/error.filter';

/**
 * Everything main.ts sets on the app, in one place, so the tests boot
 * exactly the same app (same prefix, cookies, validation).
 */
export function configureApp(app: INestApplication): void {
  // All routes live under /api. The web app proxies /api/* to us, so the
  // browser sees one origin and the cookies are first-party.
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // whitelist: unknown fields are dropped. transform: query strings become numbers etc.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Behind the Next.js proxy on the same machine: trust X-Forwarded-For from
  // loopback only, so the login rate limit counts the real client IP.
  (app as NestExpressApplication).set('trust proxy', 'loopback');
  // Plain messages for users; full details only in the server log.
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks(); // closes the DB pool and Redis on Ctrl+C / SIGTERM
}
