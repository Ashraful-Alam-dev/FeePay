import { eq, isNull, or } from 'drizzle-orm';
import type { AuthUser } from '../auth/auth.types';
import { jobs, notifications } from '../db/schema';
import type { JobRow } from './jobs.service';

/** Who sees which job: the admin sees every job; staff only the ones they started. */
export const visibleJobs = (user: AuthUser) =>
  user.role === 'admin' ? undefined : eq(jobs.createdBy, user.id);

export const canSeeJob = (user: AuthUser, job: JobRow) =>
  user.role === 'admin' || job.createdBy === user.id;

/** Notifications with no user are for every admin. */
export const visibleNotifications = (user: AuthUser) =>
  user.role === 'admin'
    ? or(isNull(notifications.userId), eq(notifications.userId, user.id))
    : eq(notifications.userId, user.id);

export const canSeeNotification = (
  user: AuthUser,
  n: { userId: string | null },
) =>
  user.role === 'admin'
    ? n.userId === null || n.userId === user.id
    : n.userId === user.id;
