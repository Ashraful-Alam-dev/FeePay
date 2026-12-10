import { validateEnv } from './env.validation';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost/db',
  REDIS_URL: 'redis://localhost:6379',
  BULLMQ_PREFIX: 'bull',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  ACCESS_TOKEN_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '7',
  CLOUDINARY_CLOUD_NAME: 'cloud',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
  API_PORT: '4000',
  WEB_ORIGIN: 'http://localhost:3000',
  APP_TIMEZONE: 'Asia/Dhaka',
};

describe('validateEnv', () => {
  it('accepts a complete environment and converts numbers', () => {
    const env = validateEnv(valid);
    expect(env.API_PORT).toBe(4000);
    expect(env.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
  });

  it('refuses to start when a variable is missing', () => {
    const { DATABASE_URL: _removed, ...missing } = valid;
    expect(() => validateEnv(missing)).toThrow(/DATABASE_URL/);
  });

  it('refuses a short JWT secret and a wrong time zone', () => {
    expect(() =>
      validateEnv({
        ...valid,
        JWT_ACCESS_SECRET: 'short',
        APP_TIMEZONE: 'UTC',
      }),
    ).toThrow(
      /JWT_ACCESS_SECRET[\s\S]*APP_TIMEZONE|APP_TIMEZONE[\s\S]*JWT_ACCESS_SECRET/,
    );
  });
});
