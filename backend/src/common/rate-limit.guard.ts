import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

export interface RateLimitOptions {
  limit: number; // requests allowed per window
  windowMs: number;
}

const RATE_LIMIT = 'rateLimit';
/** `@RateLimit({ limit: 5, windowMs: 15 * 60_000 })` on a route; needs `@UseGuards(RateLimitGuard)`. */
export const RateLimit = (o: RateLimitOptions) => SetMetadata(RATE_LIMIT, o);

/**
 * Fixed-window counter per (route, client IP), kept in this process's memory (D-020).
 * Over the limit → 429 with Retry-After (seconds until the window resets).
 * With several API instances each one counts separately; production would use Redis.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly windows = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const opts = this.reflector.get<RateLimitOptions | undefined>(
      RATE_LIMIT,
      ctx.getHandler(),
    );
    if (!opts) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const key = `${ctx.getClass().name}.${ctx.getHandler().name}:${req.ip}`;
    const now = Date.now();

    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + opts.windowMs };
      this.windows.set(key, w);
    }
    w.count += 1;
    if (w.count <= opts.limit) return true;

    const retryAfter = Math.ceil((w.resetAt - now) / 1000);
    ctx
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(retryAfter));
    throw new HttpException(
      `Too many attempts, try again in ${retryAfter} s`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
