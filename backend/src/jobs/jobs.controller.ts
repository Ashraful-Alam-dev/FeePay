import {
  Controller,
  Get,
  HttpCode,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  Sse,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { JobBoardService } from './job-board.service';
import { JobEvents } from './job-events';
import { NotificationsService } from './notifications.service';
import { QueuesService } from './queues.service';

class ListJobsQuery {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsIn(['queued', 'running', 'done', 'failed', 'active'])
  status?: 'queued' | 'running' | 'done' | 'failed' | 'active';
}

@Controller()
export class JobsController {
  constructor(
    private readonly board: JobBoardService,
    private readonly events: JobEvents,
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
  ) {}

  @Get('jobs')
  list(@CurrentUser() user: AuthUser, @Query() q: ListJobsQuery) {
    return this.board.list(user, q);
  }

  @Get('jobs/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.board.detail(user, id);
  }

  @Post('jobs/:id/retry')
  @HttpCode(202)
  retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.board.retry(user, id);
  }

  /** Streams the result file (report CSV/PDF). */
  @Get('jobs/:id/download')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.board.resultFile(user, id);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    file.stream.pipe(res);
  }

  /** Live job and notification updates (Server-Sent Events). */
  @Sse('jobs/events')
  events$(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    return this.events.forUser(user);
  }

  @Get('notifications')
  latestNotifications(@CurrentUser() user: AuthUser) {
    return this.notifications.latest(user);
  }

  @Post('notifications/read')
  @HttpCode(204)
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user);
  }

  /** What is in each BullMQ queue right now, with attempts and errors. */
  @Roles('admin')
  @Get('queues')
  queueOverview() {
    return this.queues.overview();
  }
}
