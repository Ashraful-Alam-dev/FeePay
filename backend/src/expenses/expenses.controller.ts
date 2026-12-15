import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import {
  CATEGORY_LABELS,
  ExpensesService,
  RecurringBillsService,
} from './expenses.service';
import { MAX_FILE_BYTES, MAX_FILES } from './upload';
import type {} from 'multer';

const CATEGORIES = Object.keys(CATEGORY_LABELS);
const STATUSES = ['pending', 'approved', 'rejected', 'paid'];
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MSG = 'amount must be like "1500" or "1500.50"';

class ExpenseDto {
  @IsIn(CATEGORIES)
  category: (typeof CATEGORIES)[number];

  @IsString()
  @Length(2, 120)
  vendor: string;

  @Matches(AMOUNT, { message: AMOUNT_MSG })
  amount: string;

  @IsDateString({ strict: true })
  dueDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

class UpdateExpenseDto {
  @IsOptional() @IsIn(CATEGORIES) category?: string;
  @IsOptional() @IsString() @Length(2, 120) vendor?: string;
  @IsOptional() @Matches(AMOUNT, { message: AMOUNT_MSG }) amount?: string;
  @IsOptional() @IsDateString({ strict: true }) dueDate?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class ListQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @IsIn(CATEGORIES) category?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  deleted?: boolean;
}

class RejectDto {
  @IsString()
  @Length(3, 300)
  reason: string;
}

class PayDto {
  @IsIn(['cash', 'bkash', 'nagad', 'bank'])
  method: 'cash' | 'bkash' | 'nagad' | 'bank';
}

class RecurringDto {
  @IsIn(CATEGORIES) category: string;
  @IsString() @Length(2, 120) vendor: string;
  @Matches(AMOUNT, { message: AMOUNT_MSG }) amount: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(28) dueDay: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class UpdateRecurringDto {
  @IsOptional() @Matches(AMOUNT, { message: AMOUNT_MSG }) amount?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(28) dueDay?: number;
  @IsOptional() @IsString() @Length(2, 120) vendor?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

const uploads = () =>
  FilesInterceptor('files', MAX_FILES + 1, {
    limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES + 1 },
  });

@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.expenses.list(user, q as never);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.expenses.summary(user, q as never);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(user, id);
  }

  /** Multipart: the fields plus up to 5 `files` (PDF/PNG/JPG/WEBP, 5 MB each). Status starts pending. */
  @Post()
  @UseInterceptors(uploads())
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: ExpenseDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.expenses.create(user, dto as never, files);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expenses.update(user, id, dto as never);
  }

  @Post(':id/files')
  @UseInterceptors(uploads())
  addFiles(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.expenses.addFiles(user, id, files);
  }

  @Get(':id/files/:fileId')
  async file(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res() res: Response,
  ) {
    const { file, stream } = await this.expenses.openFile(user, id, fileId);
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(file.name)}"`,
    );
    stream.pipe(res);
  }

  @Roles('admin')
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.expenses.approve(user, id);
  }

  @Roles('admin')
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDto,
  ) {
    return this.expenses.reject(user, id, dto.reason);
  }

  @Roles('admin')
  @Post(':id/pay')
  @HttpCode(200)
  pay(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayDto,
  ) {
    return this.expenses.markPaid(user, id, dto.method);
  }

  /** Soft delete (D-035). */
  @Roles('admin')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.expenses.remove(user, id);
  }

  @Roles('admin')
  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.expenses.restore(user, id);
  }
}

@Roles('admin')
@Controller('recurring-bills')
export class RecurringBillsController {
  constructor(private readonly bills: RecurringBillsService) {}

  @Get()
  list() {
    return this.bills.list();
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: RecurringDto) {
    return this.bills.create(user, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecurringDto,
  ) {
    return this.bills.update(user, id, dto);
  }

  /** "Create this month's bills now". */
  @Post('generate')
  @HttpCode(200)
  generate(@CurrentUser() user: AuthUser) {
    return this.bills.generateNow(user);
  }
}
