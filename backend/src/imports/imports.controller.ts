import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsString, Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/auth.types';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { ImportsService } from './imports.service';

class CreateImportDto {
  @IsString()
  @Matches(/^feepay-imports\/[0-9a-f-]{36}(\.csv)?$/, {
    message: 'fileId must come from /imports/sign',
  })
  fileId: string;
}

@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  // The browser asks for a signed upload ticket first.
  // Student lists are the staff's; rows outside their batch are rejected by the runner.
  @Roles('staff')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 10 * 60 * 1000 })
  @Post('sign')
  @HttpCode(200)
  sign() {
    return this.imports.signUpload();
  }

  // Called once the browser has uploaded to Cloudinary. Answers 202 right away.
  @Roles('staff')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowMs: 10 * 60 * 1000 })
  @Post()
  @HttpCode(202)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateImportDto) {
    return this.imports.create(user, dto.fileId);
  }

  @Get()
  list() {
    return this.imports.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(id);
  }
}
