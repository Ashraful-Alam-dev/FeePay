import {
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull } from 'drizzle-orm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { actorName, AuditService } from '../audit/audit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { refreshTokens, users } from '../db/schema';
import type { AuthUser } from './auth.types';
import { verifyPassword } from './password';

export interface Session {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

/** Only the SHA-256 of a refresh token is stored, so a DB leak does not leak live tokens. */
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string, ip?: string): Promise<Session> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()));
    // Same message for "no such user" and "wrong password": do not reveal which emails exist.
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      this.logger.warn(`login failed for ${email}`);
      throw new UnauthorizedException('Wrong email or password');
    }
    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      role: user.role,
      batch: user.batch,
    };
    this.logger.log(`login ok: ${user.email} (${user.role})`);
    const session = await this.issue(authUser, randomUUID());
    await this.audit.record({
      actor: authUser,
      action: 'auth.login',
      ip,
      message: `${actorName(authUser)} signed in`,
    });
    return session;
  }

  /**
   * Rotation: every refresh revokes the old token and issues a new one in the same family.
   * If a revoked token comes back, someone kept a copy (theft): revoke the whole family.
   */
  async refresh(presented: string | undefined): Promise<Session> {
    if (!presented) throw new UnauthorizedException('No refresh token');

    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, sha256(presented)));
    if (!row) throw new UnauthorizedException('Unknown refresh token');

    if (row.revokedAt) {
      await this.revokeFamily(row.familyId);
      await this.auditReuse(row.userId);
      this.logger.warn(
        `refresh token REUSE detected, family ${row.familyId} revoked`,
      );
      throw new UnauthorizedException(
        'Refresh token reused; please log in again',
      );
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    // Revoke only if still active. Two tabs refreshing at once: one wins, the other is reuse.
    const revoked = await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });
    if (revoked.length === 0) {
      await this.revokeFamily(row.familyId);
      await this.auditReuse(row.userId);
      throw new UnauthorizedException(
        'Refresh token reused; please log in again',
      );
    }

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, row.userId));
    this.logger.log(`refresh ok: ${user.email}, token rotated`);
    return this.issue(
      { id: user.id, email: user.email, role: user.role, batch: user.batch },
      row.familyId,
    );
  }

  /** Revokes the sign-in and records it, if the cookie was still known. */
  async logout(
    presented: string | undefined,
    ip?: string,
  ): Promise<AuthUser | null> {
    if (!presented) return null;
    const [row] = await this.db
      .select({
        familyId: refreshTokens.familyId,
        id: users.id,
        email: users.email,
        role: users.role,
        batch: users.batch,
      })
      .from(refreshTokens)
      .innerJoin(users, eq(users.id, refreshTokens.userId))
      .where(eq(refreshTokens.tokenHash, sha256(presented)));
    if (!row) return null;
    await this.revokeFamily(row.familyId);
    const user: AuthUser = {
      id: row.id,
      email: row.email,
      role: row.role,
      batch: row.batch,
    };
    await this.audit.record({
      actor: user,
      action: 'auth.logout',
      ip,
      message: `${actorName(user)} signed out`,
    });
    return user;
  }

  private async auditReuse(userId: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId));
    if (!user) return;
    await this.audit.record({
      actor: user,
      action: 'auth.token_reused',
      outcome: 'failed',
      message: `An old sign-in token for ${user.email} was used again. It may have been copied, so all of their sessions were signed out.`,
    });
  }

  private async revokeFamily(familyId: string) {
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(refreshTokens.familyId, familyId),
          isNull(refreshTokens.revokedAt),
        ),
      );
  }

  private async issue(user: AuthUser, familyId: string): Promise<Session> {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, email: user.email, role: user.role, batch: user.batch },
      { expiresIn: this.config.getOrThrow<number>('ACCESS_TOKEN_TTL_SECONDS') },
    );
    const refreshToken = randomBytes(32).toString('base64url');
    const days = this.config.getOrThrow<number>('REFRESH_TOKEN_TTL_DAYS');
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000),
    });
    return { user, accessToken, refreshToken };
  }
}
