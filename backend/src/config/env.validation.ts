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

// Every env var the api and worker need. If one is missing or invalid, the app won't start.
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

  // Fee reminders (D-037): the provider's monthly cap; reminders past it wait for next month.
  @IsOptional()
  @IsInt()
  @Min(1)
  REMINDER_MONTHLY_LIMIT?: number;

  // 0-1: share of fake SMS sends that fail, to try the retries. 0 in normal use.
  @IsOptional()
  @Min(0)
  @Max(1)
  SMS_FAKE_FAIL_RATE?: number;

  // Payslip email (Brevo, D-038). Without a key, payslip emails fail with a clear message.
  @IsOptional()
  @IsString()
  BREVO_API_KEY?: string;

  @IsOptional()
  @IsString()
  MAIL_FROM_EMAIL?: string;

  @IsOptional()
  @IsString()
  MAIL_FROM_NAME?: string;

  // Payslip emails per minute (Brevo's free plan allows 300 a day).
  @IsOptional()
  @IsInt()
  @Min(1)
  EMAIL_PER_MINUTE?: number;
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
