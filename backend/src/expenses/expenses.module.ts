import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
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
import { and, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { actorName, AuditService, bdt, diff } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { dhakaMonthStart } from '../common/dates';
import { DashboardModule } from '../dashboard/dashboard.module';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { recurringBills } from '../db/schema';
import { money, toMoneyString } from '../money/money';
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
class ExpensesController {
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
class RecurringBillsController {
  constructor(
    private readonly bills: RecurringBillsService,
    private readonly audit: AuditService,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Get()
  list() {
    return this.bills.list();
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: RecurringDto) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx
        .insert(recurringBills)
        .values({
          category: dto.category as never,
          vendor: dto.vendor.trim(),
          amount: toMoneyString(money(dto.amount)),
          dueDay: dto.dueDay,
          note: dto.note?.trim() || null,
          createdBy: user.id,
        })
        .returning();
      await this.audit.record(
        {
          actor: user,
          action: 'recurring_bill.created',
          targetId: b.id,
          entity: 'recurring_bill',
          after: { vendor: b.vendor, amount: b.amount, dueDay: b.dueDay },
          message: `Monthly ${CATEGORY_LABELS[b.category].toLowerCase()} bill to ${b.vendor} (${bdt(b.amount)}, due on day ${b.dueDay}) set up by ${actorName(user)}.`,
        },
        tx,
      );
      return b;
    });
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecurringDto,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(recurringBills)
        .where(eq(recurringBills.id, id))
        .for('update');
      if (!before) throw new NotFoundException('Bill not found');
      const [after] = await tx
        .update(recurringBills)
        .set({
          ...(dto.amount ? { amount: toMoneyString(money(dto.amount)) } : {}),
          ...(dto.dueDay ? { dueDay: dto.dueDay } : {}),
          ...(dto.vendor ? { vendor: dto.vendor.trim() } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.note !== undefined ? { note: dto.note.trim() || null } : {}),
        })
        .where(and(eq(recurringBills.id, id)))
        .returning();
      const pick = (b: typeof before) => ({
        vendor: b.vendor,
        amount: b.amount,
        dueDay: b.dueDay,
        active: b.active,
        note: b.note,
      });
      const d = diff(pick(before), pick(after));
      await this.audit.record(
        {
          actor: user,
          action: 'recurring_bill.edited',
          targetId: id,
          entity: 'recurring_bill',
          before: d.before,
          after: d.after,
          message: `Monthly bill to ${after.vendor} changed by ${actorName(user)}: ${
            Object.keys(d.after)
              .map((k) => `${k} ${String(d.before[k])} → ${String(d.after[k])}`)
              .join(', ') || 'no change'
          }. Applies from the next month.`,
        },
        tx,
      );
      return after;
    });
  }

  /** "Create this month's bills now": the same idempotent insert the 1st-of-month cron runs. */
  @Post('generate')
  @HttpCode(200)
  async generate(@CurrentUser() user: AuthUser) {
    const period = dhakaMonthStart();
    const result = await this.bills.generate(period);
    if (result.created)
      await this.audit.record({
        actor: user,
        action: 'recurring_bill.generated',
        message: `${result.created} monthly ${result.created === 1 ? 'bill' : 'bills'} for ${period.slice(0, 7)} created by ${actorName(user)}.`,
      });
    return { period, ...result };
  }
}

@Module({
  imports: [DashboardModule],
  controllers: [ExpensesController, RecurringBillsController],
  providers: [ExpensesService, RecurringBillsService],
  exports: [RecurringBillsService],
})
export class ExpensesModule {}
