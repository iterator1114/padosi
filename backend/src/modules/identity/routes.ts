import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  DeviceIdParams,
  LogoutBody,
  MeResult,
  OtpRequestBody,
  OtpRequestResult,
  OtpVerifyBody,
  OtpVerifyResult,
  PatchMeBody,
  PushTokenBody,
  RefreshBody,
  SessionIdParams,
  SessionsResult,
  TokensResult,
} from './schemas.js';
import { IdentityService } from './service.js';

/** HTTP layer only: parse input, call the service, shape status codes. No business rules here. */
export const identityModule: FastifyPluginAsync = async (app) => {
  const svc = new IdentityService(app.c);
  const pub = { public: true, idempotent: true };

  app.post(
    '/auth/otp/request',
    {
      config: { ...pub, errors: ['UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Auth'],
        summary: 'Login step 1: send OTP',
        description: `Sends a 6-digit code to the phone number. Use it for both login and signup: there is no separate signup API.

**When to call:** the user enters a number and taps Continue, or taps Resend.

**Next:** keep \`otp_session_id\` and call \`POST /v1/auth/otp/verify\`.

**Good to know**
- The code works for at most 5 minutes; some SMS providers expire it sooner. A new code cancels the old one.
- Disable the Resend button for \`resend_after_s\` seconds.
- Limit: 3 codes in 15 minutes and 100 in a day per number. After that you get \`RATE_LIMITED\` with \`details.retry_after_s\`.
- The answer is the same whether or not the number has an account.
- \`UPSTREAM_UNAVAILABLE\` means the SMS could not be sent: let the user try again.
- Dev server only: the demo numbers 9000000001 to 9000000009 (\`npm run seed:demo\`) get no SMS; the code is the team’s fixed test code.`,
        body: OtpRequestBody,
        response: { 200: OtpRequestResult },
      },
    },
    async (req) => svc.requestOtp(parse(OtpRequestBody, req.body), { ip: req.ip }),
  );

  app.post(
    '/auth/otp/verify',
    {
      config: { ...pub, errors: ['OTP_INVALID', 'OTP_EXPIRED', 'USER_RESTRICTED', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Auth'],
        summary: 'Login step 2: verify OTP and sign in',
        description: `Checks the code and signs the user in. If the number is new, the account is created here.

**When to call:** the user has typed the 6-digit code.

**Next:** store both tokens. If \`is_new_user\` is true, or \`user.roles\` is empty, show the role choice screen; otherwise open the home screen.

**Good to know**
- \`OTP_INVALID\` gives \`details.attempts_left\`. After 5 wrong codes, or on \`OTP_EXPIRED\`, request a new code.
- One account can be signed in on 5 devices. A sixth login signs out an older one.
- \`USER_RESTRICTED\`: the Padosi team stopped this account. \`details.status\` is \`banned\` (until they restore it) or \`suspended\` with \`details.until\` (it opens again by itself then).`,
        body: OtpVerifyBody,
        response: { 200: OtpVerifyResult },
      },
    },
    async (req) => svc.verifyOtp(parse(OtpVerifyBody, req.body), { ip: req.ip }),
  );

  app.post(
    '/auth/token/refresh',
    {
      config: { ...pub, errors: ['TOKEN_INVALID', 'USER_RESTRICTED'] },
      schema: {
        tags: ['Auth'],
        summary: 'Get a new access token',
        description: `Exchanges the refresh token for a new pair of tokens, so the user does not have to log in again.

**When to call:** any API answers \`TOKEN_EXPIRED\`. Then repeat that API with the new access token.

**Good to know**
- Save **both** new tokens. The old refresh token stops working at once.
- Never run two refreshes at the same time: using an old refresh token signs the device out for safety.
- Send the same \`device_id\` that was used at login.
- The refresh token lasts 30 days, counted again from every refresh.
- On \`TOKEN_INVALID\`, clear the tokens and show the login screen.
- On \`USER_RESTRICTED\` (suspended or banned, same \`details\` as login), clear the tokens and show why.`,
        body: RefreshBody,
        response: { 200: TokensResult },
      },
    },
    async (req) => svc.refresh(parse(RefreshBody, req.body)),
  );

  app.post(
    '/auth/logout',
    {
      config: { idempotent: true },
      schema: {
        tags: ['Auth'],
        summary: 'Log out',
        description: `Signs the user out. The tokens stop working immediately.

**When to call:** the user taps Log out. Send \`all_devices: true\` for "Log out from all devices", which includes this one.

**Next:** delete both tokens from the phone and show the login screen. The response has no body.`,
        body: LogoutBody,
        response: { 204: { type: 'null', description: 'Done' } },
      },
    },
    async (req, reply) => {
      await svc.logout(requireAuth(req), parse(LogoutBody, req.body ?? {}).all_devices);
      return reply.code(204).send();
    },
  );

  app.get(
    '/me',
    {
      schema: {
        tags: ['Profile'],
        summary: 'Get my profile',
        description: `Returns the signed-in user's profile, roles and colonies.

**When to call:** when the app opens, and to refresh the Profile screen.

**Good to know**
- \`roles\` is what the user can be (resident, worker). \`active_mode\` is the mode the app is in now. Both are empty for a new user.
- \`memberships\` lists the user's colonies. Only \`verified\` ones give access to colony content; \`pending\` is waiting for approval.
- \`photo_url\` is always null and \`badges\` always empty for now.
- \`is_staff\`: on the Padosi team. The RWA web app uses it to open \`/ops\` and show the "Padosi team console" link.`,
        response: { 200: MeResult },
      },
    },
    async (req) => svc.getMe(requireAuth(req)),
  );

  app.patch(
    '/me',
    {
      config: { errors: ['INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Profile'],
        summary: 'Update my profile',
        description: `Changes only the fields you send, and returns the full updated profile. Send at least one field.

**When to call**
- Role choice after the first login: \`{ "add_role": "resident", "active_mode": "resident" }\`
- Switch mode from Profile: \`{ "active_mode": "worker" }\`
- Profile setup: \`{ "name": "Asha", "about": "Teacher, living here since 2015" }\`. \`about\` is optional.
- Change language: \`{ "locale": "hi-IN" }\`
- Change text size (Settings): \`{ "text_size": "large" }\`. Values: \`normal\`, \`large\`, \`extra_large\`. The app chooses how big each one looks.

**Good to know**
- \`active_mode\` must be a role the user already has, or one added with \`add_role\` in the same call. Otherwise you get \`INVALID_STATE_TRANSITION\`.
- Roles can be added here but not removed.`,
        body: PatchMeBody,
        response: { 200: MeResult },
      },
    },
    async (req) => svc.patchMe(requireAuth(req), parse(PatchMeBody, req.body)),
  );

  app.put(
    '/me/devices/:device_id/push-token',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Notifications'],
        summary: 'Save this phone’s push token',
        description: `Lets the server send push notifications to this phone.

**When to call:** after login, and every time the app opens (the token can change). Get the token with \`getExpoPushTokenAsync()\` from expo-notifications, after the user allows notifications.

**Good to know**
- \`device_id\` must be the one this app sent at login, otherwise \`NOT_FOUND\`.
- If the same phone was signed in to another account, that account stops getting pushes on it.
- Logout stops pushes by itself; no need to call DELETE first.
- Android: create two notification channels at app start: \`default\`, and \`sos\` with max importance (SOS and safety alerts use it).
- Push data has \`notification_id\`, \`type\` and, when there is a screen to open, \`deeplink\`. The response has no body.`,
        params: DeviceIdParams,
        body: PushTokenBody,
        response: { 204: { type: 'null', description: 'Saved' } },
      },
    },
    async (req, reply) => {
      await svc.setPushToken(
        requireAuth(req),
        parse(DeviceIdParams, req.params).device_id,
        parse(PushTokenBody, req.body),
      );
      return reply.code(204).send();
    },
  );

  app.delete(
    '/me/devices/:device_id/push-token',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Notifications'],
        summary: 'Stop push on this phone',
        description: `Removes this phone's push token. The in-app inbox keeps working.

**When to call:** the user turns notifications off in phone settings (the app sees permission denied). The response has no body.`,
        params: DeviceIdParams,
        response: { 204: { type: 'null', description: 'Removed' } },
      },
    },
    async (req, reply) => {
      await svc.clearPushToken(requireAuth(req), parse(DeviceIdParams, req.params).device_id);
      return reply.code(204).send();
    },
  );

  app.get(
    '/me/sessions',
    {
      schema: {
        tags: ['Sessions'],
        summary: 'List my signed-in devices',
        description: `Returns every device where this account is signed in, at most 5.

**When to call:** to show the "Signed-in devices" screen. \`current: true\` marks this phone.`,
        response: { 200: SessionsResult },
      },
    },
    async (req) => svc.listSessions(requireAuth(req)),
  );

  app.delete(
    '/me/sessions/:id',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Sessions'],
        summary: 'Sign out one device',
        description: `Signs out one device from the list. It loses access immediately.

**When to call:** the user removes a device on the "Signed-in devices" screen. Take \`id\` from \`GET /v1/me/sessions\`.

**Good to know**
- To sign out this phone, use \`POST /v1/auth/logout\` instead.
- \`NOT_FOUND\` means that device is already signed out. The response has no body.`,
        params: SessionIdParams,
        response: { 204: { type: 'null', description: 'Done' } },
      },
    },
    async (req, reply) => {
      await svc.revokeSession(requireAuth(req), parse(SessionIdParams, req.params).id);
      return reply.code(204).send();
    },
  );
};
