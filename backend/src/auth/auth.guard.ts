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
 * Global guard (APP_GUARD): @Public() routes pass, everything else needs a valid
 * access_token cookie, and @Roles(...) routes also check the role.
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
      throw new ForbiddenException(
        roles.length === 1 && roles[0] === 'admin'
          ? 'Only an admin can do this.'
          : roles.length === 1 && roles[0] === 'staff'
            ? 'Only staff can do this.'
            : "Your role can't do this.",
      );
    }
    return true;
  }
}
