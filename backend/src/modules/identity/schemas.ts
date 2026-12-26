import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';
import { EXPO_TOKEN_RE } from '@/platform/providers/push.js';

/** Request bodies, matching openapi.json (tag "Auth & session" and "Profile, consent, privacy"). */

export const OtpRequestBody = z.object({
  phone: z
    .string()
    .min(10)
    .max(16)
    .describe('Indian mobile number, with or without +91')
    .meta({ examples: ['YOUR_NUMBER'] }),
  country_code: z.literal('IN').describe('Always IN for now'),
  channel: z
    .enum(['sms', 'whatsapp'])
    .default('sms')
    .describe('Use sms. WhatsApp is not connected yet, so it also sends an SMS'),
});

export const OtpVerifyBody = z.object({
  otp_session_id: z.uuid().describe('From the OTP request response'),
  code: z
    .string()
    .regex(/^\d{6}$/, 'must be 6 digits')
    .describe('The 6-digit code from the SMS')
    .meta({ examples: ['123456'] }),
  device: z.object({
    device_id: z.uuid().describe('UUID created once per app install and kept'),
    platform: z.enum(['android', 'ios', 'web']),
    app_version: z
      .string()
      .min(1)
      .max(32)
      .describe('Version of the app')
      .meta({ examples: ['1.0.0'] }),
    model: z
      .string()
      .max(64)
      .optional()
      .describe('Phone model, shown in the device list')
      .meta({ examples: ['Redmi Note 13'] }),
  }),
});

export const RefreshBody = z.object({
  refresh_token: z.string().min(20).max(200).describe('The latest refresh token you saved'),
  device_id: z.uuid().describe('Same device_id as at login'),
});

export const LogoutBody = z.object({
  all_devices: z.boolean().default(false).describe('true signs out every device, including this one'),
});

export const TextSize = z.enum(['normal', 'large', 'extra_large']);

export const PatchMeBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe('Name shown to neighbours')
      .meta({ examples: ['Asha'] }),
    about: z
      .string()
      .trim()
      .max(160)
      .optional()
      .describe('Optional "About you" line, up to 160 characters. Send an empty string to clear it')
      .meta({ examples: ['Teacher, living here since 2015'] }),
    locale: z.enum(['hi-IN', 'en-IN']).optional().describe('App language'),
    text_size: TextSize.optional().describe('Text size from Settings'),
    add_role: z.enum(['resident', 'worker']).optional().describe('Role to add to this account'),
    active_mode: z.enum(['resident', 'worker']).optional().describe('Mode the app should open in'),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'at least one field is required');

export const DeviceIdParams = z.object({
  device_id: z.uuid().describe('The device_id this app sent at login'),
});

export const PushTokenBody = z.object({
  token: z
    .string()
    .regex(EXPO_TOKEN_RE, 'must be an Expo push token')
    .describe('From expo-notifications getExpoPushTokenAsync()')
    .meta({ examples: ['ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'] }),
  provider: z.literal('expo').describe('Always expo for now'),
});

export const SessionIdParams = z.object({ id: z.uuid().describe('Session id from GET /v1/me/sessions') });

/** Responses. Used for the API docs only; the service builds the actual values. */

const Role = z.enum(['resident', 'worker']);
const MembershipRole = z.enum(['owner', 'tenant', 'family']);
const MembershipStatus = z.enum(['pending', 'verified', 'rejected', 'expired', 'ended']);

export const OtpRequestResult = z.object({
  otp_session_id: z.uuid().describe('Send this back when verifying the code'),
  resend_after_s: z.int().describe('Seconds to wait before asking for another code'),
});

export const TokensResult = z.object({
  access_token: z.string().describe('Send as Authorization: Bearer <access_token>'),
  refresh_token: z.string().describe('Only for getting new tokens. Keep it in secure storage'),
  expires_in: z.int().describe('Access token lifetime in seconds'),
});

export const OtpVerifyResult = TokensResult.extend({
  is_new_user: z.boolean().describe('true when this login created the account'),
  user: z.object({
    id: z.uuid(),
    name: z.string().nullable().describe('null until the user sets it'),
    locale: z.string(),
    memberships: z.array(
      z.object({
        id: z.uuid(),
        neighbourhood_id: z.uuid(),
        role: MembershipRole,
        status: MembershipStatus.describe('Only verified gives access to the colony'),
        admin_roles: z.array(z.string()).describe('Colony committee roles, if any'),
      }),
    ),
    roles: z.array(Role).describe('Roles this user has. Empty until chosen'),
    active_mode: Role.nullable().describe('Mode the app is in now'),
  }),
});

export const MeResult = z.object({
  id: z.uuid(),
  name: z.string().nullable().describe('null until the user sets it'),
  about: z.string().nullable().describe('"About you" line. null when not set'),
  locale: z.string(),
  text_size: TextSize.describe(
    'Settings → Text size. normal = Normal / सामान्य, large = Large / बड़ा, extra_large = Extra large / बहुत बड़ा. Default normal',
  ),
  photo_url: z.string().nullable().describe('Always null for now'),
  badges: z.array(z.string()).describe('Always empty for now'),
  memberships: z.array(
    z.object({
      id: z.uuid().describe('Use it to cancel a pending request'),
      neighbourhood_id: z.uuid(),
      colony: LocalText,
      area: LocalText.nullable(),
      city: LocalText.nullable(),
      block: LocalText.nullable(),
      unit_label: z.string().nullable().describe('Flat or house number'),
      role: MembershipRole,
      admin_roles: z
        .array(z.string())
        .describe(
          'RWA committee roles, like secretary. Not empty = can open the RWA dashboard for this colony',
        ),
      status: MembershipStatus.describe('Only verified gives access to the colony'),
      requested_at: z.iso.datetime(),
    }),
  ),
  roles: z.array(Role).describe('Roles this user has. Empty until chosen'),
  active_mode: Role.nullable().describe('Mode the app is in now'),
  is_staff: z
    .boolean()
    .describe('On the Padosi team: the web app shows the team console (/ops) and a link to it'),
});

export const SessionsResult = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      platform: z.enum(['android', 'ios', 'web']),
      model: z.string().nullable(),
      app_version: z.string().nullable(),
      last_seen_at: z.iso.datetime().nullable(),
      created_at: z.iso.datetime(),
      current: z.boolean().describe('This device'),
    }),
  ),
});

export type OtpRequestInput = z.infer<typeof OtpRequestBody>;
export type OtpVerifyInput = z.infer<typeof OtpVerifyBody>;
export type RefreshInput = z.infer<typeof RefreshBody>;
export type PatchMeInput = z.infer<typeof PatchMeBody>;
export type PushTokenInput = z.infer<typeof PushTokenBody>;
