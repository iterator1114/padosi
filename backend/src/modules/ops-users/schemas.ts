import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';
import { OPS_USER_RULES, REVEAL_REASONS } from './rules.js';

// ---------------------------------------------------------------- authenticator (CON-01)

export const MfaStatus = z.object({
  enrolled: z.boolean().describe('false: show the QR code from POST /admin/mfa/setup first'),
  verified_until: z.iso
    .datetime()
    .nullable()
    .describe('This login passed the code until then (8 hours). null = show the code screen'),
  phone_masked: z.string().describe('Step 1 of the screen: "Signed in with phone · +91 98xxx xx214"'),
});

export const MfaSetupResult = z.object({
  secret: z.string().describe('For typing into the app by hand (base32). Show it once, never store it'),
  otpauth_uri: z.string().describe('Put this in the QR code'),
});

export const MfaVerifyBody = z.object({
  code: z
    .string()
    .regex(/^\d{6}$/, 'must be 6 digits')
    .describe('The 6-digit code from the authenticator app'),
});

export const MfaVerifyResult = z.object({
  verified_until: z.iso.datetime().describe('Sidebar "Session ends in 7 h 40 min" counts down to this'),
});

// ---------------------------------------------------------------- user lookup (CON-10)

export const UserStatus = z
  .enum(['active', 'suspended', 'banned'])
  .describe('suspended ends by itself at restricted_until; banned lasts until restored');

const Home = z.object({
  membership_id: z.uuid(),
  colony: z.object({ id: z.uuid(), name: LocalText }),
  block: LocalText.nullable(),
  unit_label: z.string().nullable(),
  role: z.enum(['owner', 'tenant', 'family']),
  status: z.enum(['pending', 'verified']),
  admin_roles: z.array(z.string()).describe('RWA roles in this colony, e.g. president'),
});

export const UsersQuery = z.object({
  q: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .describe('Full mobile number, user ID, or the short "u_8f21c" form, or part of the name'),
});

const UserListItem = z.object({
  id: z.uuid(),
  short_id: z.string().describe('"u_8f21c": what the console shows as User ID'),
  name: z.string().nullable(),
  phone_masked: z.string(),
  status: UserStatus,
  joined_at: z.iso.datetime(),
  home: Home.nullable().describe('The first verified (else pending) home'),
});

export const UsersResult = z.object({
  items: z.array(UserListItem).describe(`At most ${OPS_USER_RULES.searchLimit}. Show "1 match", "3 matches"`),
});

export const UserParams = z.object({ id: z.uuid() });

export const UserDetail = z.object({
  id: z.uuid(),
  short_id: z.string(),
  name: z.string().nullable(),
  locale: z.string().describe('hi-IN or en-IN: "Hindi" / "English" on the card'),
  joined_at: z.iso.datetime(),
  status: UserStatus,
  restricted_until: z.iso.datetime().nullable(),
  restricted_reason: z.string().nullable(),
  phone_masked: z.string().describe('"+91 98xxx xx214". The full number only through reveal-phone'),
  homes: z.array(Home),
  roles: z.array(z.enum(['resident', 'worker'])),
  active_mode: z.enum(['resident', 'worker']).nullable().describe('"Resident (worker mode off)"'),
  devices: z.object({
    active: z.int(),
    items: z.array(
      z.object({
        platform: z.enum(['android', 'ios', 'web']),
        model: z.string().nullable(),
        app_version: z.string().nullable(),
        last_seen_at: z.iso.datetime().nullable(),
      }),
    ),
  }),
  reports_against: z.int().describe('Reports on the user, their posts and comments'),
  is_staff: z.boolean().describe('Padosi team: cannot be suspended or logged out from here'),
  reveals_left_today: z.int().describe(`Of ${OPS_USER_RULES.revealsPerDay} in the last 24 hours, for you`),
});

export const RevealBody = z.object({
  reason: z
    .enum(REVEAL_REASONS)
    .describe(
      'police = "Police request (attach letter)", callback = "User asked support to call back", safety = "Safety emergency"',
    ),
  note: z.string().trim().min(3).max(300).describe('"Ticket or note", e.g. #S-1182'),
});

export const RevealResult = z.object({
  phone: z.string().describe('Full number, E.164. Hide it after visible_for_s; never save it'),
  visible_for_s: z.int(),
  reveals_left_today: z.int(),
});

export const EndSessionsResult = z.object({ ended: z.int().describe('Devices signed out') });

export const RestrictBody = z
  .object({
    action: z.enum(['suspend', 'ban']),
    days: z
      .union([z.literal(1), z.literal(7), z.literal(30)])
      .optional()
      .describe('For suspend: 1, 7 or 30'),
    reason: z
      .string()
      .trim()
      .min(3)
      .max(300)
      .describe('Shown to the team on the card; kept in the audit log'),
  })
  .refine((b) => b.action === 'ban' || b.days !== undefined, { message: 'days is required', path: ['days'] });

export const RestoreBody = z.object({
  reason: z.string().trim().min(3).max(300),
});
