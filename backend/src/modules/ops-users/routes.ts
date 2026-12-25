import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { OPS_USER_RULES as R } from './rules.js';
import {
  EndSessionsResult,
  MfaSetupResult,
  MfaStatus,
  MfaVerifyBody,
  MfaVerifyResult,
  RestoreBody,
  RestrictBody,
  RevealBody,
  RevealResult,
  UserDetail,
  UserParams,
  UsersQuery,
  UsersResult,
} from './schemas.js';
import { OpsUsersService } from './service.js';

const STAFF_BEFORE_CODE =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else). Works before the authenticator code.';
const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen).';

/** Padosi team console: authenticator check (Figma CON-01) and user lookup (CON-10). */
export const opsUsersModule: FastifyPluginAsync = async (app) => {
  const svc = new OpsUsersService(app.c);

  app.get(
    '/admin/mfa',
    {
      config: { staff: 'before-mfa', errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Authenticator: is this login checked?',
        description: `Every staff login needs a 6-digit code from an authenticator app before any other \`/admin\` call. The check lasts 8 hours.

**When to call:** after the phone login, and when any \`/admin\` call answers \`MFA_REQUIRED\`.

**Then**
- \`verified_until\` in the future: open the console. The sidebar shows "Session ends in …" from it.
- \`enrolled: false\`: call \`POST /admin/mfa/setup\` and show the QR code, then the code boxes.
- otherwise: show the code boxes (CON-01) and call \`POST /admin/mfa/verify\`.

**Good to know**
- ${STAFF_BEFORE_CODE}`,
        response: { 200: MfaStatus },
      },
    },
    async (req) => svc.mfaStatus(requireAuth(req)),
  );

  app.post(
    '/admin/mfa/setup',
    {
      config: { staff: 'before-mfa', errors: ['ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Authenticator: first-time setup',
        description: `A new secret for the authenticator app. Show \`otpauth_uri\` as a QR code and \`secret\` for typing by hand.

**When to call:** \`GET /admin/mfa\` said \`enrolled: false\`. Calling again gives a new secret until the first code is accepted.

**Good to know**
- ${STAFF_BEFORE_CODE}
- \`INVALID_STATE_TRANSITION\`: already set up. "Lost device?": the team lead resets it with \`npm run ops:reset-mfa\`.
- Works with Google Authenticator, Microsoft Authenticator, Authy and 1Password.`,
        response: { 200: MfaSetupResult },
      },
    },
    async (req) => svc.setupMfa(requireAuth(req), req.ip),
  );

  app.post(
    '/admin/mfa/verify',
    {
      config: { staff: 'before-mfa', errors: ['ROLE_FORBIDDEN', 'OTP_INVALID', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Authenticator: check the code ("Verify & continue")',
        description: `Checks the 6-digit code. On success the staff routes open for this login for 8 hours.

**Good to know**
- ${STAFF_BEFORE_CODE}
- \`OTP_INVALID\` gives \`details.attempts_left\`. After ${R.mfaMaxFails} wrong codes: \`RATE_LIMITED\` for ${R.mfaLockMinutes} minutes.
- A code works once. Wait for the next one if the same code is sent again.
- The first correct code after setup finishes the setup.`,
        body: MfaVerifyBody,
        response: { 200: MfaVerifyResult },
      },
    },
    async (req) => svc.verifyMfa(requireAuth(req), parse(MfaVerifyBody, req.body).code, req.ip),
  );

  app.get(
    '/admin/users',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Find a user',
        description: `The search box of User lookup (CON-10).

**When to call:** when the search is submitted. One match: open its card (\`GET /admin/users/:id\`).

**Good to know**
- ${STAFF_ONLY}
- A full mobile number finds that exact account. A user ID, or the short form on the card ("u_8f21c"), finds by ID. Anything else searches names.
- Phone numbers are always masked here.`,
        querystring: UsersQuery,
        response: { 200: UsersResult },
      },
    },
    async (req) => svc.search(requireAuth(req), parse(UsersQuery, req.query).q),
  );

  app.get(
    '/admin/users/:id',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'User card',
        description: `Everything on the user card: chips, phone (masked), colony · flat · role, roles, devices, reports against, and account status.

**Good to know**
- ${STAFF_ONLY}
- Chips: "Resident" when \`roles\` has resident, "Verified" when a home is verified, "Suspended"/"Banned" from \`status\`.
- \`is_staff\`: hide "Log out all devices" and "Suspend…".`,
        params: UserParams,
        response: { 200: UserDetail },
      },
    },
    async (req) => svc.user(requireAuth(req), parse(UserParams, req.params).id),
  );

  app.post(
    '/admin/users/:id/reveal-phone',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Reveal the full phone number',
        description: `"Why do you need the number?" then "Reveal for 60 s".

**Good to know**
- ${STAFF_ONLY}
- Logged with your name, reason, note and time. The user will see it in their data export.
- At most ${R.revealsPerDay} reveals per staff member in 24 hours: then \`RATE_LIMITED\`.
- Hide the number after \`visible_for_s\`. Do not copy it into tickets.`,
        params: UserParams,
        body: RevealBody,
        response: { 200: RevealResult },
      },
    },
    async (req) =>
      svc.revealPhone(
        requireAuth(req),
        parse(UserParams, req.params).id,
        parse(RevealBody, req.body),
        req.ip,
      ),
  );

  app.post(
    '/admin/users/:id/logout-all',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Log out all devices',
        description: `Signs the user out everywhere at once. They can log in again with an OTP.

**Good to know**
- ${STAFF_ONLY}
- \`ROLE_FORBIDDEN\` also for a Padosi team account or yourself.`,
        params: UserParams,
        response: { 200: EndSessionsResult },
      },
    },
    async (req) => svc.logoutAll(requireAuth(req), parse(UserParams, req.params).id, req.ip),
  );

  app.post(
    '/admin/users/:id/suspend',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Suspend or ban',
        description: `"Suspend…": \`suspend\` for 1, 7 or 30 days (it ends by itself), or \`ban\` until someone restores it.

**Good to know**
- ${STAFF_ONLY}
- Signs the user out of every device at once. Login then answers \`USER_RESTRICTED\` with the status and end time.
- Sending it again changes the action or the time (e.g. a suspension becomes a ban).
- \`ROLE_FORBIDDEN\` also for a Padosi team account or yourself.`,
        params: UserParams,
        body: RestrictBody,
        response: { 200: UserDetail },
      },
    },
    async (req) =>
      svc.restrict(requireAuth(req), parse(UserParams, req.params).id, parse(RestrictBody, req.body), req.ip),
  );

  app.post(
    '/admin/users/:id/restore',
    {
      config: {
        staff: true,
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Restore a suspended or banned account',
        description: `Lifts a suspension or ban now. The user logs in again with an OTP.

**Good to know**
- ${STAFF_ONLY}
- \`INVALID_STATE_TRANSITION\`: the account is not suspended or banned.`,
        params: UserParams,
        body: RestoreBody,
        response: { 200: UserDetail },
      },
    },
    async (req) =>
      svc.restore(requireAuth(req), parse(UserParams, req.params).id, parse(RestoreBody, req.body), req.ip),
  );
};
