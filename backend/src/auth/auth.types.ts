import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';

/** The logged-in user, taken from the access token. */
export interface AuthUser {
  id: string;
  email: string;
  role: 'admin' | 'staff';
  batch: string | null;
}

/** null for admin (sees every batch), the staff user's batch otherwise. */
export function batchScope(user: AuthUser): string | null {
  return user.role === 'admin' ? null : user.batch;
}

export const IS_PUBLIC = 'isPublic';
/** Route needs no login (login, refresh, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
/** Route is only for these roles. */
export const Roles = (...roles: AuthUser['role'][]) =>
  SetMetadata(ROLES, roles);

/** `@CurrentUser() user: AuthUser` in a controller method. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<{ user: AuthUser }>().user,
);

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';
/** The refresh cookie is only sent to /api/auth/*, never to other routes. */
export const REFRESH_COOKIE_PATH = '/api/auth';
