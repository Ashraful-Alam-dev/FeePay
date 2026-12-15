import { Inject, Injectable } from '@nestjs/common';
import { and, desc, isNull, sql } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.types';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { notifications } from '../db/schema';
import { visibleNotifications } from './job-visibility';

/** The bell: the user's latest notifications and how many are unread. */
@Injectable()
export class NotificationsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async latest(user: AuthUser) {
    const [items, unread] = await Promise.all([
      this.db
        .select()
        .from(notifications)
        .where(visibleNotifications(user))
        .orderBy(desc(notifications.createdAt))
        .limit(20),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(visibleNotifications(user), isNull(notifications.readAt))),
    ]);
    return { items, unread: unread[0].n };
  }

  async markAllRead(user: AuthUser) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(visibleNotifications(user), isNull(notifications.readAt)));
  }
}
