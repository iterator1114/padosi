import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyContextConfig, FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Env } from '@/config/env.js';
import { safeEqual, sha256 } from '@/platform/security/crypto.js';
import { ERROR_STATUS, type ErrorCode } from './errors.js';

/**
 * Swagger UI at /docs, OpenAPI JSON at /docs/json. Built from the same zod schemas the handlers parse with.
 * - local: open. dev/staging: only with DOCS_PASSWORD (user "padosi"). prod: never.
 */
type DocsMode = 'open' | 'password' | 'off';

const DOCS_USER = 'padosi';

export function docsMode(env: Pick<Env, 'APP_ENV' | 'DOCS_PASSWORD'>): DocsMode {
  if (env.APP_ENV === 'prod') return 'off';
  if (env.DOCS_PASSWORD) return 'password';
  return env.APP_ENV === 'local' ? 'open' : 'off';
}

const DESCRIPTION = `
Backend API for the Padosi app. All paths below are relative to this server.

### Login flow
1. \`POST /v1/auth/otp/request\` with the phone number. Keep \`otp_session_id\`; allow "Resend" after \`resend_after_s\` seconds.
2. \`POST /v1/auth/otp/verify\` with the 6-digit code. If the number is new, the account is created here.
3. Store \`access_token\` and \`refresh_token\` in secure storage. Send \`Authorization: Bearer <access_token>\` on every call marked with a lock.
4. The access token lives \`expires_in\` seconds. On \`TOKEN_EXPIRED\`, call \`POST /v1/auth/token/refresh\` once, save **both** new tokens and repeat the request. An old refresh token used twice ends the session, so never run two refreshes at the same time.
5. On \`TOKEN_INVALID\`, clear the tokens and show the login screen.

### Idempotency-Key
Calls that list this header need a new UUID per user action. Reuse the same UUID only when retrying the same request after a network failure. This page fills in a new one on every Execute.

### Errors
Every error has the same shape: \`{ "error": { "code", "message", "details", "request_id" } }\`. Decide by \`code\`, and show the app's own English/Hindi text, not \`message\`. \`RATE_LIMITED\` carries \`details.retry_after_s\`.

### Try it here
Run login, copy \`access_token\`, press **Authorize** and paste it. Requesting an OTP can send a **real SMS**, so use only your own number.
`;

type JsonSchema = Record<string, unknown>;

function toJson(schema: unknown, io: 'input' | 'output'): JsonSchema {
  if (!(schema instanceof z.ZodType)) return schema as JsonSchema;
  const { $schema: _drop, ...json } = z.toJSONSchema(schema, { io, target: 'draft-2020-12' });
  return json;
}

function errorResponses(codes: Iterable<ErrorCode>): Record<string, JsonSchema> {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of new Set(codes)) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, list]) => [
      String(status),
      {
        description: list.join(', '),
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'details', 'request_id'],
            properties: {
              code: { type: 'string', enum: list },
              message: { type: 'string' },
              details: { type: 'object', additionalProperties: true },
              request_id: { type: 'string' },
            },
          },
        },
      },
    ]),
  );
}

/** Login, idempotency and common errors come from the route's own config, so docs cannot disagree with it. */
function describeRoute(schema: JsonSchema, config: FastifyContextConfig, isApi: boolean): JsonSchema {
  const out: JsonSchema = { ...schema };
  for (const part of ['body', 'params', 'querystring'] as const) {
    if (schema[part]) out[part] = toJson(schema[part], 'input');
  }
  const response = Object.fromEntries(
    Object.entries((schema.response ?? {}) as Record<string, unknown>).map(([status, s]) => {
      const json = toJson(s, 'output');
      return [status, { description: 'Success', ...json }];
    }),
  );
  if (!isApi) return { ...out, security: [], ...(schema.response ? { response } : {}) };

  const codes: ErrorCode[] = [...(config.errors ?? []), 'RATE_LIMITED', 'INTERNAL'];
  if (!config.public) codes.push('TOKEN_EXPIRED', 'TOKEN_INVALID');
  if (config.idempotent) codes.push('IDEMPOTENCY_CONFLICT');
  if (config.idempotent || schema.body || schema.params || schema.querystring)
    codes.push('VALIDATION_FAILED');

  out.security = config.public ? [] : [{ bearerAuth: [] }];
  out.response = { ...response, ...errorResponses(codes) };
  if (config.idempotent) {
    out.headers = {
      type: 'object',
      required: ['Idempotency-Key'],
      properties: {
        'Idempotency-Key': {
          type: 'string',
          format: 'uuid',
          description: 'New UUID per user action. This page replaces it on every Execute.',
          examples: ['0b9c1c1e-5d0c-4f0e-9d7c-0e6c0a4f2b11'],
        },
      },
    };
  }
  return out;
}

/** Runs in the browser (sent as text), so it must not use anything from this file or declare named functions. */
function freshIdempotencyKey(req: { headers: Record<string, string> }) {
  if (req.headers['Idempotency-Key']) {
    // crypto.randomUUID does not exist on http://192.168.x.x, getRandomValues does.
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    let hex = '';
    for (const x of b) hex += x.toString(16).padStart(2, '0');
    req.headers['Idempotency-Key'] = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }
  return req;
}

/** Call before any route is registered. */
export async function registerDocs(app: FastifyInstance): Promise<void> {
  // Route schemas are documentation only: handlers validate with parse(), so errors keep our format.
  app.setValidatorCompiler(() => () => true);
  app.setSerializerCompiler(() => (data) => JSON.stringify(data));

  if (docsMode(app.c.env) === 'off') return;

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Padosi API', version: '1.0.0', description: DESCRIPTION },
      servers: [{ url: '/', description: 'This server' }],
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
      tags: [
        { name: 'Auth', description: 'OTP login, token refresh, logout' },
        { name: 'Profile', description: 'The signed-in user' },
        { name: 'Colony', description: 'Find and join a colony' },
        { name: 'Verification', description: 'Get verified by 2 neighbours or the RWA' },
        { name: 'Household', description: 'Family members in the same flat, added by invite link' },
        { name: 'RWA admin', description: 'For the RWA web dashboard' },
        { name: 'Uploads', description: 'Upload photos and documents straight to private storage' },
        { name: 'Padosi team', description: 'Internal console. Padosi staff only' },
        { name: 'Notices', description: 'RWA notices: send, read report, residents’ list' },
        { name: 'Feed', description: 'Colony feed: posts, replies, reactions' },
        { name: 'Safety', description: 'Report and block' },
        { name: 'Colony Status', description: 'Power, water, gas, internet and lift' },
        { name: 'Essentials', description: 'Essential numbers and the timings board' },
        { name: 'Notifications', description: 'Inbox, settings and push tokens' },
        { name: 'Sessions', description: 'Signed-in devices' },
        { name: 'Complaints', description: 'Raise and follow complaints; the RWA assigns and resolves them' },
        { name: 'App config', description: 'Start-up config, force update, banner and legal pages' },
        { name: 'Consent', description: 'What the user allowed, with the version of the text they saw' },
        { name: 'Analytics', description: 'App events for the pilot dashboards' },
        {
          name: 'Webhooks',
          description: 'Called by outside vendors (SMS delivery reports), not by the apps',
        },
        { name: 'Health', description: 'For monitoring, not for the app' },
      ],
    },
    transform: ({ schema, url, route }) => ({
      url,
      schema: describeRoute(
        (schema ?? {}) as JsonSchema,
        (route as { config?: FastifyContextConfig }).config ?? {},
        url.startsWith('/v1/'),
      ),
    }),
  });
}

/** Call after the auth and rate-limit plugins, so password guesses are rate limited too. */
export async function registerDocsUi(app: FastifyInstance): Promise<void> {
  const mode = docsMode(app.c.env);
  if (mode === 'off') return;

  await app.register(async (docs) => {
    // /docs has its own password; it must not ask for an app access token.
    docs.addHook('onRoute', (route) => {
      route.config = { ...route.config, public: true };
    });

    if (mode === 'password') {
      const expected = sha256(`${DOCS_USER}:${app.c.env.DOCS_PASSWORD}`);
      docs.addHook('onRequest', async (req, reply) => {
        const [scheme, value] = (req.headers.authorization ?? '').split(' ');
        const given =
          scheme?.toLowerCase() === 'basic' && value ? Buffer.from(value, 'base64') : Buffer.alloc(0);
        if (!safeEqual(sha256(given.toString('utf8')), expected)) {
          return reply
            .code(401)
            .header('www-authenticate', 'Basic realm="Padosi API docs", charset="UTF-8"')
            .send('Password required');
        }
      });
    }

    await docs.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        persistAuthorization: mode === 'open',
        displayRequestDuration: true,
        requestInterceptor: freshIdempotencyKey,
      } as Record<string, unknown>,
    });
  });
}
