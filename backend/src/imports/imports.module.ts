import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsString, Matches } from 'class-validator';
import { desc } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { jobRuns } from '../db/schema';
import { registerQueues } from '../queue/queue.config';
import { CloudinaryFileStore, FileStore } from './file-store';
import { ImportsService } from './imports.service';

class CreateImportDto {
  @IsString()
  @Matches(/^feeflow-imports\/[0-9a-f-]{36}(\.csv)?$/, {
    message: 'fileId must come from /imports/sign',
  })
  fileId: string;
}

@Controller()
class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    @Inject(DB) private readonly db: Db,
  ) {}

  /** Step 1: the browser asks for a signed upload ticket. */
  @Roles('admin')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 10 * 60 * 1000 })
  @Post('imports/sign')
  @HttpCode(200)
  sign() {
    return this.imports.signUpload();
  }

  /** Step 3: after uploading to Cloudinary, the browser starts the import. Returns 202 at once. */
  @Roles('admin')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowMs: 10 * 60 * 1000 })
  @Post('imports')
  @HttpCode(202)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateImportDto) {
    return this.imports.create(user, dto.fileId);
  }

  @Get('imports')
  list() {
    return this.imports.list();
  }

  @Get('imports/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(id);
  }

  /** Scheduler run history for the /jobs page (one row per attempt). */
  @Get('job-runs')
  jobRuns() {
    return this.db
      .select()
      .from(jobRuns)
      .orderBy(desc(jobRuns.startedAt))
      .limit(50);
  }
}

@Module({
  imports: [registerQueues()],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    { provide: FileStore, useClass: CloudinaryFileStore },
  ],
})
export class ImportsModule {}
