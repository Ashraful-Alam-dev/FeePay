import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { actorName, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { batchScope, CurrentUser, Roles } from '../auth/auth.types';
import { StudentsService } from './students.service';

class ListQuery {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class CreateStudentDto {
  @Matches(/^[A-Za-z0-9-]{1,20}$/, {
    message: 'studentCode: letters, digits and - only',
  })
  studentCode: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @Matches(/^[A-Za-z0-9]{1,10}$/, { message: 'batch: letters and digits only' })
  batch: string;

  @Matches(/^01\d{9}$/, { message: 'guardianPhone must look like 01XXXXXXXXX' })
  guardianPhone: string;

  @IsUUID()
  feePlanId: string;
}

class UpdateStudentDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{1,10}$/, { message: 'batch: letters and digits only' })
  batch?: string;

  @IsOptional()
  @Matches(/^01\d{9}$/, { message: 'guardianPhone must look like 01XXXXXXXXX' })
  guardianPhone?: string;

  @IsOptional()
  @IsUUID()
  feePlanId?: string;
}

const FIELD_NAMES: Record<string, string> = {
  name: 'name',
  batch: 'batch',
  guardianPhone: 'guardian phone',
  feePlanId: 'fee plan',
};

@Controller()
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly audit: AuditService,
  ) {}

  @Get('students')
  list(@CurrentUser() user: AuthUser, @Query() query: ListQuery) {
    return this.students.list(
      batchScope(user),
      query.q,
      query.page,
      query.pageSize,
    );
  }

  @Get('students/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.students.get(batchScope(user), id);
  }

  // Students and their fees are the staff's (own batch); the admin only looks.
  @Roles('staff')
  @Post('students')
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateStudentDto) {
    this.ownBatch(user, dto.batch);
    const s = await this.students.create(dto);
    await this.audit.record({
      actor: user,
      action: 'student.created',
      targetId: s.id,
      message: `New student ${s.studentCode} (${s.name}) added to batch ${s.batch} by ${actorName(user)}`,
    });
    return s;
  }

  @Roles('staff')
  @Patch('students/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudentDto,
  ) {
    await this.students.get(batchScope(user), id); // 404 outside the batch
    if (dto.batch !== undefined) this.ownBatch(user, dto.batch);
    const s = await this.students.update(id, dto);
    const changed = Object.keys(dto).map((k) => FIELD_NAMES[k] ?? k);
    await this.audit.record({
      actor: user,
      action: 'student.updated',
      targetId: s.id,
      message: `Student ${s.studentCode} (${s.name}) updated by ${actorName(user)}${changed.length ? `: ${changed.join(', ')} changed` : ''}`,
    });
    return s;
  }

  @Roles('staff')
  @Post('students/:id/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.changeStatus(user, id, 'inactive');
  }

  @Roles('staff')
  @Post('students/:id/activate')
  @HttpCode(200)
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.changeStatus(user, id, 'active');
  }

  private async changeStatus(
    user: AuthUser,
    id: string,
    status: 'active' | 'inactive',
  ) {
    await this.students.get(batchScope(user), id); // 404 outside the batch
    const s = await this.students.setStatus(id, status);
    const verb = status === 'active' ? 'activated' : 'deactivated';
    await this.audit.record({
      actor: user,
      action: `student.${verb}`,
      targetId: s.id,
      message: `Student ${s.studentCode} (${s.name}) ${verb} by ${actorName(user)}`,
    });
    return s;
  }

  /** Staff keep students in their own batch only. */
  private ownBatch(user: AuthUser, batch: string) {
    if (batch !== user.batch)
      throw new ForbiddenException(
        `You can only add or move students in batch ${user.batch}`,
      );
  }

  @Get('fee-plans')
  feePlans() {
    return this.students.feePlans();
  }
}
