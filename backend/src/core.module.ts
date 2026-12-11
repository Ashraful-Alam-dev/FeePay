import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from './audit/audit.module';
import { validateEnv } from './config/env.validation';
import { DatabaseModule } from './db/database.module';

/** Shared by the api (AppModule) and the worker (WorkerModule): config + database. */
@Module({
  imports: [
    // Reads backend/.env. Values already in process.env win (tests use that
    // to point at the test database). Missing or invalid values stop the app.
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validate: validateEnv,
    }),
    DatabaseModule,
    AuditModule,
  ],
})
export class CoreModule {}
