import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsEmail, IsString, MinLength } from 'class-validator';
import type { CookieOptions, Request, Response } from 'express';
import { actorName, AuditService } from '../audit/audit.service';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { AuthService, Session } from './auth.service';
import type { AuthUser } from './auth.types';
import {
  ACCESS_COOKIE,
  CurrentUser,
  Public,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
} from './auth.types';

class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  /** 5 attempts per 15 minutes per IP; the 6th gets 429 with Retry-After. */
  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 5, windowMs: 15 * 60 * 1000 })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.login(dto.email, dto.password);
    this.setCookies(res, session);
    await this.audit.record({
      actor: session.user,
      action: 'auth.login',
      ip: req.ip,
      message: `${actorName(session.user)} signed in`,
    });
    return { user: session.user };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const session = await this.auth.refresh(this.refreshCookie(req));
      this.setCookies(res, session);
      return { user: session.user };
    } catch (err) {
      this.clearCookies(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.logout(this.refreshCookie(req));
    this.clearCookies(res);
    if (user) {
      await this.audit.record({
        actor: user,
        action: 'auth.logout',
        ip: req.ip,
        message: `${actorName(user)} signed out`,
      });
    }
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  private refreshCookie(req: Request): string | undefined {
    return (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE
    ];
  }

  // httpOnly: JavaScript cannot read them (XSS cannot steal them).
  // Secure: only sent over HTTPS (browsers treat localhost as secure).
  // SameSite=Lax: not sent on cross-site POSTs (blocks CSRF on our POST routes).
  private base(): CookieOptions {
    return { httpOnly: true, secure: true, sameSite: 'lax' };
  }

  private setCookies(res: Response, s: Session) {
    res.cookie(ACCESS_COOKIE, s.accessToken, {
      ...this.base(),
      path: '/',
      maxAge: this.config.getOrThrow<number>('ACCESS_TOKEN_TTL_SECONDS') * 1000,
    });
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      ...this.base(),
      path: REFRESH_COOKIE_PATH,
      maxAge:
        this.config.getOrThrow<number>('REFRESH_TOKEN_TTL_DAYS') *
        24 *
        3600 *
        1000,
    });
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, { ...this.base(), path: '/' });
    res.clearCookie(REFRESH_COOKIE, {
      ...this.base(),
      path: REFRESH_COOKIE_PATH,
    });
  }
}
