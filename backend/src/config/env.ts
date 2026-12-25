import { z } from 'zod';

/**
 * All configuration comes from environment variables, validated once at startup.
 * A bad or missing value stops the process with a readable list, instead of failing later at runtime.
 * In AWS the values come from ECS task definitions + Secrets Manager; locally from `.env`.
 */
const bool = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((v) => v === 'true');

const secret = z.string().min(32, 'must be at least 32 characters');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(['local', 'dev', 'staging', 'prod']).default('local'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY: bool('true'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      ),

    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1).optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    /** Relay's LISTEN connection. Defaults to DATABASE_URL; must not be a transaction pooler (port 6543). */
    RELAY_LISTEN_DATABASE_URL: z.string().min(1).optional(),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

    AWS_REGION: z.string().default('ap-south-1'),
    SQS_ENDPOINT: z.string().min(1).optional(),
    SQS_DEFAULT_QUEUE_URL: z.string().min(1),
    SQS_SOS_QUEUE_URL: z.string().min(1),

    JWT_PRIVATE_KEY: z.string().min(1),
    JWT_PUBLIC_KEY: z.string().min(1),
    JWT_ISSUER: z.string().default('padosi'),

    PHONE_HASH_PEPPER: secret,
    OTP_HMAC_SECRET: secret,
    PII_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be a base64-encoded 32-byte key'),

    SMS_PROVIDER: z.enum(['console', 'memory', 'messagecentral', 'msg91']).default('console'),
    /** MSG91 dashboard → Authkey. Secret: .env locally, Secrets Manager in AWS. */
    MSG91_AUTH_KEY: z.string().min(1).optional(),
    /** MSG91 SMS template id; the DLT template and sender id are linked to it in the MSG91 dashboard. */
    MSG91_OTP_TEMPLATE_ID: z.string().min(1).optional(),
    /** Variable name used in the template text, e.g. ##otp## → "otp". Case-sensitive. */
    MSG91_OTP_VAR: z.string().min(1).default('otp'),
    MSG91_BASE_URL: z.url().default('https://control.msg91.com/api/v5'),
    MSG91_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),

    /** Message Central VerifyNow (development). It creates and checks the code itself. Token is a secret. */
    MESSAGECENTRAL_AUTH_TOKEN: z.string().min(1).optional(),
    MESSAGECENTRAL_COUNTRY_CODE: z
      .string()
      .regex(/^\d{1,3}$/, 'digits only, e.g. 91')
      .default('91'),
    MESSAGECENTRAL_BASE_URL: z.url().default('https://cpaas.messagecentral.com'),
    SMS_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

    /**
     * Notice SMS (BE-35): urgent notice not read in 24 hours, or "Send SMS" on RWA-07. Separate from OTP.
     * console = log only, memory = tests. The fallback vendor is used when the first one gives no
     * delivery receipt in SMS_RECEIPT_WAIT_S seconds, or fails.
     */
    SMS_NOTICE_PRIMARY: z.enum(['console', 'memory', 'messagecentral', 'msg91']).default('console'),
    SMS_NOTICE_FALLBACK: z.enum(['console', 'memory', 'messagecentral', 'msg91']).optional(),
    SMS_RECEIPT_WAIT_S: z.coerce.number().int().min(5).max(3600).default(20),
    /** DLT-approved MSG91 templates for the notice SMS, with variables ##colony## and ##title##. */
    MSG91_NOTICE_TEMPLATE_ID: z.string().min(1).optional(),
    MSG91_NOTICE_TEMPLATE_ID_HI: z.string().min(1).optional(),
    /** Message Central SMS: DLT sender id (header), principal entity id and template ids. */
    MESSAGECENTRAL_SENDER_ID: z.string().min(1).optional(),
    MESSAGECENTRAL_ENTITY_ID: z.string().min(1).optional(),
    MESSAGECENTRAL_NOTICE_TEMPLATE_ID: z.string().min(1).optional(),
    MESSAGECENTRAL_NOTICE_TEMPLATE_ID_HI: z.string().min(1).optional(),
    /** The notice SMS text. Must match the DLT template word for word; {colony} and {title} are filled in. */
    SMS_NOTICE_TEXT_EN: z
      .string()
      .min(10)
      .default('Urgent notice from {colony} RWA: {title}. Open the Padosi app to read it.'),
    SMS_NOTICE_TEXT_HI: z.string().min(10).default('{colony} RWA की ज़रूरी सूचना: {title}. Padosi ऐप में पढ़ें।'),
    /** Delivery receipts: vendors call /v1/webhooks/sms/{vendor}?key=… with this value. Secret. */
    /**
     * Demo logins (BE-18 seed), local/dev only: 10-digit numbers, comma-separated, that get no SMS and
     * take DEV_TEST_OTP as the code. Refused in staging/prod.
     */
    DEV_TEST_PHONES: z
      .string()
      .transform((v) =>
        v
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().regex(/^[6-9]\d{9}$/, 'each number: 10 digits starting with 6-9')).max(50))
      .optional(),
    DEV_TEST_OTP: z
      .string()
      .regex(/^\d{6}$/, '6 digits')
      .optional(),
    SMS_WEBHOOK_KEY: z.string().min(16).optional(),

    /** console = log only (local). memory = tests. expo = Expo Push Service (Android + iOS). */
    PUSH_PROVIDER: z.enum(['console', 'memory', 'expo']).default('console'),
    /** Expo → Access tokens. Optional: only needed when "Enhanced push security" is on. Secret. */
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    EXPO_PUSH_BASE_URL: z.url().default('https://exp.host/--/api/v2/push'),
    PUSH_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    /** Time zone for quiet hours and the daily push cap. */
    NOTIFY_TIME_ZONE: z.string().default('Asia/Kolkata'),

    /** Swagger at /docs: open on local; on dev/staging it exists only with this password; never on prod. */
    DOCS_PASSWORD: z.string().min(12, 'must be at least 12 characters').optional(),

    RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120),

    /** Colony invite links (QR on the poster) are `${INVITE_BASE_URL}/${code}`. The app opens them. */
    INVITE_BASE_URL: z
      .url()
      .default('https://padosi.app/join')
      .transform((u) => u.replace(/\/+$/, '')),
    /** RWA web dashboard, for the "claim admin access" link sent to an RWA. */
    RWA_WEB_URL: z
      .url()
      .default('https://rwa.padosi.app')
      .transform((u) => u.replace(/\/+$/, '')),

    /** Ola Maps place search for the New colony map (console). Unset = the console uses free OpenStreetMap search. */
    OLA_MAPS_API_KEY: z.string().min(10).optional(),
    OLA_MAPS_BASE_URL: z
      .url()
      .default('https://api.olamaps.io')
      .transform((u) => u.replace(/\/+$/, '')),

    /** Cloudflare R2 for uploads. All four unset = uploads off (the routes answer UPSTREAM_UNAVAILABLE). */
    R2_ACCOUNT_ID: z
      .string()
      .regex(/^[a-f0-9]{32}$/, 'the 32-character account id')
      .optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /** Private bucket for verification documents. */
    R2_DOCUMENTS_BUCKET: z.string().min(1).optional(),
    R2_ENDPOINT: z.url().optional(),
  })
  .superRefine((e, ctx) => {
    const realEnv = e.APP_ENV === 'staging' || e.APP_ENV === 'prod';
    if (realEnv && e.SMS_PROVIDER !== 'msg91') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'staging/prod must use msg91',
      });
    }
    if (realEnv && e.PUSH_PROVIDER !== 'expo') {
      ctx.addIssue({ code: 'custom', path: ['PUSH_PROVIDER'], message: 'staging/prod must use expo' });
    }
    if (e.SMS_PROVIDER === 'msg91') {
      for (const key of ['MSG91_AUTH_KEY', 'MSG91_OTP_TEMPLATE_ID'] as const) {
        if (!e[key])
          ctx.addIssue({ code: 'custom', path: [key], message: 'required when SMS_PROVIDER=msg91' });
      }
    }
    if (e.SMS_PROVIDER === 'messagecentral' && !e.MESSAGECENTRAL_AUTH_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['MESSAGECENTRAL_AUTH_TOKEN'],
        message: 'required when SMS_PROVIDER=messagecentral',
      });
    }
    for (const [which, vendor] of [
      ['SMS_NOTICE_PRIMARY', e.SMS_NOTICE_PRIMARY],
      ['SMS_NOTICE_FALLBACK', e.SMS_NOTICE_FALLBACK],
    ] as const) {
      const need =
        vendor === 'msg91'
          ? (['MSG91_AUTH_KEY', 'MSG91_NOTICE_TEMPLATE_ID'] as const)
          : vendor === 'messagecentral'
            ? ([
                'MESSAGECENTRAL_AUTH_TOKEN',
                'MESSAGECENTRAL_SENDER_ID',
                'MESSAGECENTRAL_ENTITY_ID',
                'MESSAGECENTRAL_NOTICE_TEMPLATE_ID',
              ] as const)
            : [];
      for (const key of need)
        if (!e[key])
          ctx.addIssue({ code: 'custom', path: [key], message: `required when ${which}=${vendor}` });
    }
    if (e.SMS_NOTICE_FALLBACK && e.SMS_NOTICE_FALLBACK === e.SMS_NOTICE_PRIMARY)
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_NOTICE_FALLBACK'],
        message: 'must differ from SMS_NOTICE_PRIMARY',
      });
    const r2 = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_DOCUMENTS_BUCKET'] as const;
    if (r2.some((k) => e[k]))
      for (const key of r2)
        if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'set all R2_* values, or none' });
    if (e.DEV_TEST_PHONES?.length && realEnv)
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_TEST_PHONES'],
        message: 'test numbers are for local/dev only',
      });
    if (Boolean(e.DEV_TEST_PHONES?.length) !== Boolean(e.DEV_TEST_OTP))
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_TEST_OTP'],
        message: 'set DEV_TEST_PHONES and DEV_TEST_OTP together',
      });
    if (realEnv && e.NODE_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['NODE_ENV'],
        message: 'staging/prod must run with NODE_ENV=production',
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // `KEY=` in a .env file means "not set", so optional values and defaults still work.
  const result = EnvSchema.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const env = result.data;
  // PEM keys are often stored on one line with literal "\n".
  return {
    ...env,
    JWT_PRIVATE_KEY: env.JWT_PRIVATE_KEY.replace(/\\n/g, '\n'),
    JWT_PUBLIC_KEY: env.JWT_PUBLIC_KEY.replace(/\\n/g, '\n'),
  };
}
