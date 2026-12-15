import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Roles } from '../auth/auth.types';
import { AuditService } from './audit.service';

class AuditQuery {
  @IsOptional()
  @IsIn(['success', 'failed'])
  outcome?: 'success' | 'failed';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  // payment, expense, employee, payroll_entry, payroll_run, student...
  @IsOptional()
  @IsString()
  @MaxLength(40)
  entity?: string;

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

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Roles('admin')
  @Get()
  list(@Query() query: AuditQuery) {
    return this.audit.list(query);
  }
}
