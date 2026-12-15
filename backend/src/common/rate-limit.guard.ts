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
import { RedisService } from '../redis/redis.service';

export interface RateLimitOptions {
  limit: number; // requests allowed per window
  windowMs: number;
}

const RATE_LIMIT = 'rateLimit';
/** `@RateLimit({ limit: 5, windowMs: 15 * 60_000 })` on a route; needs `@UseGuards(RateLimitGuard)`. */
export const RateLimit = (o: RateLimitOptions) => SetMetadata(RATE_LIMIT, o);

/**
 * Fixed-window counter per route and client IP, kept in Redis so every API instance
 * shares one count (D-033). Over the limit you get 429 with Retry-After.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.get<RateLimitOptions | undefined>(
      RATE_LIMIT,
      ctx.getHandler(),
    );
    if (!opts) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const name = `${ctx.getClass().name}.${ctx.getHandler().name}:${req.ip}`;
    const { allowed, retryAfterMs } = await this.redis.hit(
      name,
      opts.limit,
      opts.windowMs,
    );
    if (allowed) return true;

    const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
    ctx
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(retryAfter));
    const wait =
      retryAfter < 60
        ? `${retryAfter} seconds`
        : `${Math.ceil(retryAfter / 60)} minutes`;
    throw new HttpException(
      `Too many attempts. Please try again in ${wait}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
