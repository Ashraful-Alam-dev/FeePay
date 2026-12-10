import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createDb, Db } from './client';

/** Inject with `@Inject(DB) private readonly db: Db`. */
export const DB = Symbol('DB');
const CONNECTION = Symbol('CONNECTION');

/** Closes the pool when the app shuts down, so no connection is left open. */
@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(
    @Inject(CONNECTION) private readonly conn: ReturnType<typeof createDb>,
  ) {}

  async onApplicationShutdown() {
    await this.conn.pool.end();
    Logger.log('PostgreSQL pool closed', 'Database');
  }
}

@Global()
@Module({
  providers: [
    {
      provide: CONNECTION,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createDb(config.getOrThrow<string>('DATABASE_URL')),
    },
    {
      provide: DB,
      inject: [CONNECTION],
      useFactory: (conn: ReturnType<typeof createDb>): Db => conn.db,
    },
    PoolCloser,
  ],
  exports: [DB],
})
export class DatabaseModule {}
