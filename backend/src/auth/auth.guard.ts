import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { ACCESS_COOKIE, AuthUser, IS_PUBLIC, ROLES } from './auth.types';

/**
 * Runs on every route (registered as APP_GUARD).
 * 1. @Public() routes pass.
 * 2. Otherwise the access_token cookie must hold a valid, unexpired JWT.
 * 3. @Roles(...) routes also check the role.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = (req.cookies as Record<string, string> | undefined)?.[
      ACCESS_COOKIE
    ];
    if (!token) throw new UnauthorizedException('Not logged in');

    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        email: string;
        role: AuthUser['role'];
        batch: string | null;
      }>(token);
      req.user = {
        id: payload.sub,
        email: payload.email,
        role: payload.role,
        batch: payload.batch,
      };
    } catch {
      throw new UnauthorizedException('Session expired');
    }

    const roles = this.reflector.getAllAndOverride<AuthUser['role'][]>(
      ROLES,
      targets,
    );
    if (roles && !roles.includes(req.user.role)) {
      throw new ForbiddenException('Not allowed for your role');
    }
    return true;
  }
}
