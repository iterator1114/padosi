/**
 * The analytics event catalogue (TR-DATA-02): every event the apps may send, who owns it and its props.
 * Names come from the PRD "Analytics events" of each Lean v1 feature that is built. An event that is
 * not here is rejected at ingest. Add an event here, with its props, when its screen ships, and bump
 * CATALOGUE_VERSION when an existing event changes.
 *
 * Props carry no free text, phone numbers, names, flat numbers or exact places (TR-DATA-03): only
 * true/false, whole numbers, or one of a fixed list of values. Every prop is optional.
 *
 * `source: 'server'`: the backend writes the event in the same transaction as the action (track.ts),
 * so it is counted exactly once. The apps must not send these; POST /v1/events rejects them.
 */
import { CATEGORIES as POST_CATEGORIES, REACTIONS } from '@/modules/feed/schemas.js';
import { POSITIONS } from '@/modules/claims/schemas.js';
import {
  CATEGORIES as COMPLAINT_CATEGORIES,
  PRIORITIES as COMPLAINT_PRIORITIES,
  STATUSES as COMPLAINT_STATUSES,
} from '@/modules/complaints/rules.js';
import { PRIORITIES as NOTICE_PRIORITIES, SCOPES } from '@/modules/notices/schemas.js';
import { KINDS, STATES } from '@/modules/status/schemas.js';
import { HOUSEHOLD_RELATIONS } from '@/platform/db/schema.js';

/** 2: outcome events moved to the server, server-only events added. */
export const CATALOGUE_VERSION = 2;

/** 'bool', 'int' (0 to 10 000 000), or the allowed values. */
export type PropType = 'bool' | 'int' | readonly string[];

export interface EventSpec {
  /** Product area that owns the event (PRD feature). */
  owner: string;
  props: Record<string, PropType>;
  /** Written by the backend only. */
  source?: 'server';
}

const PATHS = ['vouch', 'rwa_approval', 'document'] as const;

export const CATALOGUE: Record<string, EventSpec> = {
  // App-wide. Lets DAU / MAU count people who open the app and do nothing else.
  app_opened: { owner: 'app', props: { cold_start: 'bool' } },

  // F23 Verification & Profile
  signup_started: { owner: 'F23', props: {} },
  otp_verified: { owner: 'F23', source: 'server', props: { is_new_user: 'bool' } },
  colony_selected: { owner: 'F23', props: { source: ['search', 'invite_link'] } },
  verification_method_chosen: { owner: 'F23', props: { method: PATHS } },
  verification_submitted: { owner: 'F23', source: 'server', props: { method: PATHS } },
  verification_approved: {
    owner: 'F23',
    source: 'server',
    props: { method: [...PATHS, 'founding', 'household'] },
  },
  verification_rejected: { owner: 'F23', source: 'server', props: {} },
  vouch_given: { owner: 'F23', source: 'server', props: {} },
  household_member_linked: {
    owner: 'F23',
    source: 'server',
    props: { relation: HOUSEHOLD_RELATIONS, senior: 'bool' },
  },
  membership_ended: { owner: 'F23', source: 'server', props: { by: ['self', 'rwa', 'household'] } },
  profile_completed: { owner: 'F23', props: { has_photo: 'bool' } },

  // F1 Colony Feed
  feed_viewed: { owner: 'F1', props: {} },
  post_created: {
    owner: 'F1',
    props: {
      category: POST_CATEGORIES,
      media_type: ['text', 'photo', 'voice'],
      audience: ['colony', 'area'],
    },
  },
  post_reacted: { owner: 'F1', props: { reaction: REACTIONS } },
  comment_created: { owner: 'F1', source: 'server', props: { is_reply: 'bool' } },
  post_shared_whatsapp: { owner: 'F1', props: {} },
  feed_filter_used: { owner: 'F1', props: { category: POST_CATEGORIES } },
  search_performed: { owner: 'F1', props: { results: 'int' } },

  // F18 Digital Notice Board
  notice_drafted: { owner: 'F18', props: { ai_used: 'bool' } },
  notice_sent: { owner: 'F18', source: 'server', props: { priority: NOTICE_PRIORITIES, target: SCOPES } },
  notice_reminder_sent: {
    owner: 'F18',
    source: 'server',
    props: { channel: ['push', 'sms'], by: ['rwa', 'auto'] },
  },
  notice_read: { owner: 'F18', props: { priority: NOTICE_PRIORITIES } },
  rwa_admin_claimed: { owner: 'F18', source: 'server', props: { position: POSITIONS } },
  colony_created: { owner: 'F18', source: 'server', props: {} },

  // F25 Colony Status & Essentials
  status_viewed: { owner: 'F25', props: {} },
  status_updated: { owner: 'F25', source: 'server', props: { kind: KINDS, state: STATES } },
  status_confirmed: { owner: 'F25', props: { kind: KINDS } },
  essentials_opened: { owner: 'F25', props: {} },

  // F16 Auto Translate & Voice (only the language switch is built)
  ui_language_changed: { owner: 'F16', props: { language: ['en', 'hi'] } },

  // F19 Complaint Tracker
  complaint_created: {
    owner: 'F19',
    source: 'server',
    props: {
      category: COMPLAINT_CATEGORIES,
      priority: COMPLAINT_PRIORITIES,
      visibility: ['public', 'private'],
      ai_overridden: 'bool',
    },
  },
  complaint_plus_one: { owner: 'F19', props: { category: COMPLAINT_CATEGORIES } },
  complaint_reopened: { owner: 'F19', source: 'server', props: { category: COMPLAINT_CATEGORIES } },
  complaint_status_changed: { owner: 'F19', source: 'server', props: { status: COMPLAINT_STATUSES } },
  complaint_closed: { owner: 'F19', source: 'server', props: { resolve_hours: 'int', auto: 'bool' } },
  complaint_escalated: { owner: 'F19', source: 'server', props: { category: COMPLAINT_CATEGORIES } },

  // Padosi team console
  console_login: { owner: 'console', props: {} },
};

export type Rejection = 'unknown_event' | 'server_only' | `unknown_prop:${string}` | `bad_value:${string}`;

/** Events only the backend writes. */
export const SERVER_EVENTS = Object.keys(CATALOGUE).filter((k) => CATALOGUE[k]!.source === 'server');

const MAX_INT = 10_000_000;

/** Null when the event and its props are in the catalogue, else why not. */
export function checkEvent(
  name: string,
  props: Record<string, unknown>,
  from: 'app' | 'server' = 'app',
): Rejection | null {
  const spec = Object.hasOwn(CATALOGUE, name) ? CATALOGUE[name] : undefined;
  if (!spec) return 'unknown_event';
  if (from === 'app' && spec.source === 'server') return 'server_only';
  if (from === 'server' && spec.source !== 'server') return 'unknown_event';
  for (const [key, value] of Object.entries(props)) {
    const type = Object.hasOwn(spec.props, key) ? spec.props[key] : undefined;
    if (!type) return `unknown_prop:${key}`;
    const ok =
      type === 'bool'
        ? typeof value === 'boolean'
        : type === 'int'
          ? Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_INT
          : typeof value === 'string' && type.includes(value);
    if (!ok) return `bad_value:${key}`;
  }
  return null;
}
