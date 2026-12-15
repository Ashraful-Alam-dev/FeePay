import {
  Body,
  Controller,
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

@Controller()
export class StudentsController {
  constructor(private readonly students: StudentsService) {}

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
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateStudentDto) {
    return this.students.create(user, dto);
  }

  @Roles('staff')
  @Patch('students/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudentDto,
  ) {
    return this.students.update(user, id, dto);
  }

  @Roles('staff')
  @Post('students/:id/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.students.setStatus(user, id, 'inactive');
  }

  @Roles('staff')
  @Post('students/:id/activate')
  @HttpCode(200)
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.students.setStatus(user, id, 'active');
  }

  @Get('fee-plans')
  feePlans() {
    return this.students.feePlans();
  }
}
