import 'reflect-metadata'; // class-transformer reads decorator metadata
import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

/**
 * Every environment variable the backend (api + worker) needs.
 * If one is missing or invalid, the app refuses to start.
 */
export class Env {
  @Matches(/^postgres(ql)?:\/\//, {
    message: 'DATABASE_URL must start with postgresql://',
  })
  DATABASE_URL: string;

  @IsOptional()
  @Matches(/^postgres(ql)?:\/\//, {
    message: 'TEST_DATABASE_URL must start with postgresql://',
  })
  TEST_DATABASE_URL?: string;

  @Matches(/^rediss?:\/\//, {
    message: 'REDIS_URL must start with redis:// or rediss://',
  })
  REDIS_URL: string;

  @IsString()
  @IsNotEmpty()
  BULLMQ_PREFIX: string;

  @IsOptional()
  @IsString()
  TEST_BULLMQ_PREFIX?: string;

  @IsString()
  @MinLength(32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters',
  })
  JWT_ACCESS_SECRET: string;

  @IsInt()
  @Min(60)
  ACCESS_TOKEN_TTL_SECONDS: number;

  @IsInt()
  @Min(1)
  @Max(30)
  REFRESH_TOKEN_TTL_DAYS: number;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_CLOUD_NAME: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_KEY: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_SECRET: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  API_PORT: number;

  @IsUrl({ require_tld: false })
  WEB_ORIGIN: string;

  @IsIn(['Asia/Dhaka'])
  APP_TIMEZONE: string;
}

/** Used by ConfigModule.forRoot({ validate }). Throws one error listing every problem. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const env = plainToInstance(Env, raw, { enableImplicitConversion: true });
  const errors = validateSync(env, { skipMissingProperties: false });

  if (errors.length > 0) {
    const lines = errors.flatMap((e) =>
      Object.values(e.constraints ?? { invalid: `${e.property} is invalid` }),
    );
    throw new Error(`Invalid environment:\n- ${lines.join('\n- ')}`);
  }
  return env;
}
