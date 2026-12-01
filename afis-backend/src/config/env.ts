import { z } from 'zod';
import dotenv from 'dotenv';

// Load environment variables from .env
dotenv.config();

export const DEV_ML_FALLBACK_TOKEN = 'afis_ml_default_dev_secret_token_at_least_32_chars';

/**
 * Zod schema for validated application configuration.
 * Fails fast at startup if required variables are missing or secrets are weak.
 *
 * NOTE ON REDIS:
 * Redis (REDIS_URL) is optional. When omitted or unavailable, the application runs
 * in single-instance mode (in-memory caching and local WebSocket events).
 * Multi-instance scaling with synchronized cache and Socket.io cross-instance broadcasts
 * requires a valid REDIS_URL.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(5001),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required').default('mongodb://localhost:27017/afis_db'),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters long'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  FRONTEND_URL: z.string().default('http://localhost:8080'),
  ML_SERVICE_URL: z.string().default('http://localhost:8000'),
  ML_SERVICE_TOKEN: z.string().optional(),
  // OpenStreetMap network snapshot (afis-ml/tools/osm_rail_network.py) used to place stations on the
  // wagon map when this database has no OSM-located stations. Default: data/network/osm-india-rail-network.json.
  NETWORK_SNAPSHOT_FILE: z.string().optional(),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(100),
  DATA_GOV_IN_API_KEY: z.string().optional(),
  DATA_GOV_KEY: z.string().optional(),
  DATA_GOV_IN_BASE_URL: z.string().default('https://api.data.gov.in/resource'),
  // Resource for the scheduled commodity-wise sync. No default: the former default
  // (9ef84268-d588-465a-a308-a864a43d0070) is "Current Daily Price of Various Commodities from
  // Various Markets (Mandi)", not railway freight. Historical railway statistics are imported from
  // the registered files instead (scripts/datasets-cli.ts).
  DATA_GOV_FREIGHT_RESOURCE: z.string().optional().default(''),
  DATA_GOV_STATION_RESOURCE: z.string().optional().default(''),
  // Open-Meteo commercial plan key (customer-api.open-meteo.com). Unset = free API, non-commercial use only.
  OPEN_METEO_API_KEY: z.string().optional(),
  GOV_DATA_SYNC_CRON: z.string().default('0 2 * * *'),
  ENABLE_WEBSOCKET: z.preprocess((val) => val === 'true' || val === true || val === undefined, z.boolean()).default(true),
  ENABLE_AUDIT_LOG: z.preprocess((val) => val === 'true' || val === true || val === undefined, z.boolean()).default(true),
  // Background jobs (gov data sync, weather polling, alert checks). Off only for a frozen screenshot stack.
  ENABLE_SCHEDULED_JOBS: z.preprocess((val) => val === 'true' || val === true || val === undefined, z.boolean()).default(true),
  PROMETHEUS_PORT: z.coerce.number().default(9090),
  LOG_LEVEL: z.string().optional(),
  LOG_TO_FILE: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  APP_VERSION: z.string().default('1.0.0'),
  GIT_COMMIT_SHA: z.string().default('unknown'),
  BUILD_TIMESTAMP: z.string().optional(),
  MAX_CONCURRENT_SESSIONS: z.coerce.number().default(5),
  MONGODB_REPLICA_SET: z.string().optional(),
  MONGODB_TLS: z.string().optional(),
  MONGODB_AUTH_SOURCE: z.string().optional(),
  MONGODB_TLS_CA_FILE: z.string().optional(),
  MONGODB_TLS_CERT_FILE: z.string().optional(),
  MONGODB_TLS_KEY_FILE: z.string().optional(),
  MONGODB_DEBUG: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  ENCRYPTION_MASTER_KEY: z.string().optional(),
  SSL_CERT_DIR: z.string().optional(),
  TLS_CERT_FILE: z.string().optional(),
  EMAIL_MODE: z.enum(['stub', 'smtp']).default('stub'),
  EMAIL_FROM: z.string().default('noreply@example.com'),
  EMAIL_SMTP_HOST: z.string().optional(),
  EMAIL_SMTP_PORT: z.coerce.number().default(587),
  EMAIL_SMTP_USER: z.string().optional(),
  EMAIL_SMTP_PASS: z.string().optional(),
  EMAIL_SMTP_SECURE: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  APP_BASE_URL: z.string().default('http://localhost:5001'),
  // Payments (Razorpay). Unset = payments unavailable (API answers 503, nothing is simulated).
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Booking statuses in which a customer may pay. The applicable railway process decides
  // this; it is configuration, not a fixed sequence.
  PAYMENT_ALLOWED_STATUSES: z.string().default('approved,in-transit,delivered'),
  // Delayed-fulfilment proposals. Unset = no response deadline / no reminders (booking stays
  // awaiting the customer and is flagged for operator review; silence is never consent).
  DELAY_OFFER_RESPONSE_HOURS: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().positive().max(24 * 60).optional()),
  OFFER_REMINDER_HOURS: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().positive().max(24 * 30).optional()),
  // How often the follow-up/re-evaluation job runs when ENABLE_SCHEDULED_JOBS is on.
  REEVALUATION_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(15),
  // Optional planning durations set by the railway (business-configured assumptions, labelled as
  // such). Unset = the step is reported as "not evaluated" and excluded from estimates, never guessed.
  PLANNING_RAKE_FORMATION_HOURS: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().min(0).max(240).optional()),
  PLANNING_LOADING_HOURS: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().min(0).max(240).optional()),
  // Wagon location records older than this are flagged as possibly stale in the decision checks.
  WAGON_DATA_MAX_AGE_HOURS: z.coerce.number().positive().max(24 * 365).default(24),
  // Live (real-money) keys are refused unless explicitly enabled; amounts currently come from
  // the AFIS indicative tariff table, which is not verified official tariff data.
  ALLOW_LIVE_PAYMENTS: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  // Development mail catcher for the stub email provider (never allowed in production).
  ENABLE_DEV_OUTBOX: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  ENFORCE_LEGACY_EMAIL_VERIFICATION: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  LEGACY_VERIFICATION_CUTOFF_TIMESTAMP: z.coerce.number().default(1779148800000),
  // IP-18: Configurable Booking Windows & Capacity Guard
  BOOKING_WINDOW_MIN_DAYS_AHEAD: z.coerce.number().min(0).default(0),
  BOOKING_WINDOW_MAX_DAYS_AHEAD: z.coerce.number().min(1).default(90),
  BOOKING_DAILY_OPEN_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:mm format').default('00:00'),
  BOOKING_DAILY_CLOSE_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:mm format').default('23:59'),
  BOOKING_TIMEZONE: z.string().default('Asia/Kolkata'),
  BOOKING_MAX_DAILY_STATION_CAPACITY_MT: z.coerce.number().min(1).default(50000),
  ENFORCE_INVENTORY_CAPACITY_GUARD: z.preprocess((val) => val === 'true' || val === true, z.boolean()).default(false),
  BOOKING_MIN_AVAILABLE_WAGONS: z.coerce.number().min(0).default(1),
}).transform((data) => {
  // In development and test, populate development fallback token if omitted or empty
  if (!data.ML_SERVICE_TOKEN || data.ML_SERVICE_TOKEN.trim() === '') {
    if (data.NODE_ENV !== 'production') {
      data.ML_SERVICE_TOKEN = DEV_ML_FALLBACK_TOKEN;
    }
  }
  return data as typeof data & { ML_SERVICE_TOKEN: string };
}).superRefine((data, ctx) => {
  const token = data.ML_SERVICE_TOKEN ? data.ML_SERVICE_TOKEN.trim() : '';

  if (data.NODE_ENV === 'production') {
    // 1. In production, ML_SERVICE_TOKEN must be explicitly set and cannot be empty
    if (!token) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ML_SERVICE_TOKEN'],
        message: 'Production configuration error: ML_SERVICE_TOKEN must be explicitly set and cannot be empty.',
      });
      return;
    }

    // 2. In production, never permit the development fallback token
    if (token === DEV_ML_FALLBACK_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ML_SERVICE_TOKEN'],
        message: 'Production configuration error: ML_SERVICE_TOKEN cannot use the development fallback token.',
      });
      return;
    }

    // 3. Strict minimum length of 32 characters in production
    if (token.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ML_SERVICE_TOKEN'],
        message: 'Production configuration error: ML_SERVICE_TOKEN must be at least 32 characters long.',
      });
      return;
    }

    // 4. In production, REDIS_URL is mandatory for distributed token revocation and rate limiting
    const redisUrl = data.REDIS_URL ? data.REDIS_URL.trim() : '';
    if (!redisUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'Production configuration error: REDIS_URL must be explicitly configured in production mode for distributed token revocation and rate limiting.',
      });
      return;
    }

    try {
      const parsed = new URL(redisUrl);
      if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REDIS_URL'],
          message: 'Production configuration error: REDIS_URL must use redis:// or rediss:// protocol.',
        });
        return;
      }
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'Production configuration error: REDIS_URL must be a valid URL.',
      });
      return;
    }

    if (data.ENABLE_DEV_OUTBOX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_DEV_OUTBOX'],
        message: 'Production configuration error: ENABLE_DEV_OUTBOX must not be enabled in production.',
      });
      return;
    }

    // 5. In production, if EMAIL_MODE is smtp, validate SMTP credentials
    if (data.EMAIL_MODE === 'smtp') {
      if (!data.EMAIL_SMTP_HOST || data.EMAIL_SMTP_HOST.trim() === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['EMAIL_SMTP_HOST'],
          message: 'Production configuration error: EMAIL_SMTP_HOST is required when EMAIL_MODE=smtp.',
        });
      }
      if (!data.EMAIL_SMTP_USER || data.EMAIL_SMTP_USER.trim() === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['EMAIL_SMTP_USER'],
          message: 'Production configuration error: EMAIL_SMTP_USER is required when EMAIL_MODE=smtp.',
        });
      }
      if (!data.EMAIL_SMTP_PASS || data.EMAIL_SMTP_PASS.trim() === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['EMAIL_SMTP_PASS'],
          message: 'Production configuration error: EMAIL_SMTP_PASS is required when EMAIL_MODE=smtp.',
        });
      }
    }

    // 6. In production, if custom APP_BASE_URL is provided, it must use https://
    if (data.APP_BASE_URL && data.APP_BASE_URL !== 'http://localhost:5001') {
      try {
        const appUrl = new URL(data.APP_BASE_URL);
        if (appUrl.protocol !== 'https:') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['APP_BASE_URL'],
            message: 'Production configuration error: APP_BASE_URL must use https:// in production.',
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['APP_BASE_URL'],
          message: 'Production configuration error: APP_BASE_URL must be a valid URL.',
        });
      }
    }
  } else {
    // Development/test: minimum length of 16 characters if specified
    if (token && token.length < 16) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ML_SERVICE_TOKEN'],
        message: 'ML_SERVICE_TOKEN must be at least 16 characters long.',
      });
      return;
    }

    // Non-production: REDIS_URL is optional, but if provided, must be a valid redis:// or rediss:// URL
    const redisUrl = data.REDIS_URL ? data.REDIS_URL.trim() : '';
    if (redisUrl) {
      try {
        const parsed = new URL(redisUrl);
        if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['REDIS_URL'],
            message: 'REDIS_URL must use redis:// or rediss:// protocol.',
          });
          return;
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REDIS_URL'],
          message: 'REDIS_URL must be a valid URL.',
        });
        return;
      }
    }
  }

  // Booking window configuration validations (all environments)
  if (data.BOOKING_WINDOW_MIN_DAYS_AHEAD > data.BOOKING_WINDOW_MAX_DAYS_AHEAD) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['BOOKING_WINDOW_MIN_DAYS_AHEAD'],
      message: 'Configuration error: BOOKING_WINDOW_MIN_DAYS_AHEAD cannot exceed BOOKING_WINDOW_MAX_DAYS_AHEAD.',
    });
  }

  if (data.BOOKING_DAILY_OPEN_TIME > data.BOOKING_DAILY_CLOSE_TIME) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['BOOKING_DAILY_OPEN_TIME'],
      message: 'Configuration error: BOOKING_DAILY_OPEN_TIME cannot be later than BOOKING_DAILY_CLOSE_TIME.',
    });
  }

  try {
    Intl.DateTimeFormat(undefined, { timeZone: data.BOOKING_TIMEZONE });
  } catch {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['BOOKING_TIMEZONE'],
      message: `Configuration error: BOOKING_TIMEZONE "${data.BOOKING_TIMEZONE}" is not a valid IANA timezone.`,
    });
  }
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: Record<string, any> = process.env): Env {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const errorDetails = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    const message = `[FATAL] Invalid environment configuration:\n${errorDetails}\nPlease check your .env file against .env.example.`;
    console.error(message);
    throw new Error(message);
  }
  return result.data;
}

const parsedEnv = parseEnv();

export const env = new Proxy(parsedEnv, {
  get(target, prop: string | symbol) {
    if (prop === 'NODE_ENV' && process.env.NODE_ENV) {
      return process.env.NODE_ENV;
    }
    return (target as any)[prop];
  },
});
export default env;
