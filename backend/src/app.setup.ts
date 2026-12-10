import { INestApplication, ValidationPipe } from '@nestjs/common';

/**
 * Everything main.ts sets on the app, in one place, so the tests boot
 * exactly the same app (same prefix, validation).
 */
export function configureApp(app: INestApplication): void {
  // All routes live under /api.
  app.setGlobalPrefix('api');
  // whitelist: unknown fields are dropped. transform: query strings become numbers etc.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks(); // closes the DB pool and Redis on Ctrl+C / SIGTERM
}
