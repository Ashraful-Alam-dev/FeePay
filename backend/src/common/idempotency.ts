import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import type { RedisService } from '../redis/redis.service';

/**
 * Runs `fn` once per Idempotency-Key (Redis, 24 h; D-033). The same key again returns
 * the first response; with a different body it is a 422; while the first is still
 * running, a 409. A failure frees the key so the client can retry with it.
 */
export async function idempotent<T>(
  redis: RedisService,
  scope: string,
  user: AuthUser,
  key: string | undefined,
  body: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key))
    throw new BadRequestException(
      'Idempotency-Key header is required (8-100 letters, digits, - or _)',
    );
  const claim = await redis.idemClaim(scope, user.id, key, body);
  if (claim.state === 'mismatch')
    throw new UnprocessableEntityException(
      'This Idempotency-Key was used with a different request',
    );
  if (claim.state === 'done') return claim.response.body as T;
  if (claim.state === 'busy')
    throw new ConflictException(
      'A request with this Idempotency-Key is still in progress',
    );
  try {
    const result = await fn();
    await redis.idemDone(scope, user.id, key, body, {
      statusCode: 202,
      body: result,
    });
    return result;
  } catch (err) {
    await redis.idemAbort(scope, user.id, key);
    throw err;
  }
}
