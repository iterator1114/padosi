import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Typed view of the tables, for queries only.
 * The SQL files in /migrations are the source of truth (constraints, RLS, PostGIS, partitions).
 * When you add a migration, mirror the columns you query here.
 */

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const timestamps = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
};

export type AppRole = 'resident' | 'worker';
export type TextSize = 'normal' | 'large' | 'extra_large';
export type Platform = 'android' | 'ios' | 'web';
export type MembershipRole = 'owner' | 'tenant' | 'family';
export type MembershipStatus = 'pending' | 'verified' | 'rejected' | 'expired' | 'ended';
export type VerificationPath = 'vouch' | 'rwa_approval' | 'document';
export type DocType = 'electricity_bill' | 'rent_agreement' | 'id_with_address';
export type DocumentStatus = 'submitted' | 'approved' | 'rejected' | 'closed';
export type VouchStatus = 'sent' | 'vouched' | 'declined' | 'expired';
export type PushProviderName = 'expo';

// ---------- Identity ----------
export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  phoneHash: bytea('phone_hash').notNull(),
  phoneEnc: bytea('phone_enc').notNull(),
  countryCode: char('country_code', { length: 2 }).notNull(),
  name: text('name'),
  about: text('about'),
  locale: text('locale').notNull().default('hi-IN'),
  textSize: text('text_size').$type<TextSize>().notNull().default('normal'),
  photoKey: text('photo_key'),
  status: text('status').$type<'active' | 'restricted' | 'banned' | 'deleting'>().notNull().default('active'),
  roles: text('roles')
    .array()
    .$type<AppRole[]>()
    .notNull()
    .default(sql`'{}'::text[]`),
  activeMode: text('active_mode').$type<AppRole>(),
  restrictedUntil: ts('restricted_until'),
  restrictedReason: text('restricted_reason'),
  ...timestamps,
  deletedAt: ts('deleted_at'),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  deviceId: text('device_id').notNull(),
  platform: text('platform').$type<Platform>().notNull(),
  appVersion: text('app_version'),
  model: text('model'),
  refreshHash: bytea('refresh_hash').notNull(),
  familyId: uuid('family_id').notNull(),
  ver: integer('ver').notNull().default(1),
  pushTokenEnc: bytea('push_token_enc'),
  pushProvider: text('push_provider').$type<PushProviderName>(),
  pushTokenHash: bytea('push_token_hash'),
  lastSeenAt: ts('last_seen_at'),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  /** Staff only: this login passed the authenticator check until then (Figma CON-01). */
  mfaUntil: ts('mfa_until'),
  ...timestamps,
});

// ---------- Colony ----------
/** A name in both app languages. */
export interface LocalText {
  en: string;
  hi?: string;
}

export const places = pgTable('places', {
  id: uuid('id').primaryKey(),
  parentId: uuid('parent_id'),
  level: text('level').$type<'city' | 'area' | 'neighbourhood' | 'block'>().notNull(),
  name: jsonb('name').$type<LocalText>().notNull(),
});

export const neighbourhoods = pgTable('neighbourhoods', {
  id: uuid('id').primaryKey(),
  placeId: uuid('place_id').notNull(),
  status: text('status').$type<'setup' | 'pilot' | 'live' | 'paused'>().notNull(),
  kind: text('kind').$type<'gated' | 'open'>().notNull(),
  plan: text('plan').$type<'basic' | 'pro' | 'enterprise'>().notNull().default('basic'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  inviteCode: text('invite_code')
    .notNull()
    .default(sql`new_invite_code()`),
  languages: text('languages').array().$type<('en' | 'hi')[]>().notNull().default(['en', 'hi']),
  createdBy: uuid('created_by'),
  pincode: text('pincode'),
  ...timestamps,
});

export const units = pgTable('units', {
  id: uuid('id').primaryKey(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  blockPlaceId: uuid('block_place_id'),
  label: text('label').notNull(),
  type: text('type').$type<'flat' | 'house' | 'shop' | 'plot'>().notNull(),
  ...timestamps,
});

export const foundingRequests = pgTable('founding_requests', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  pincode: char('pincode', { length: 6 }).notNull(),
  requesterRole: text('requester_role').$type<'resident' | 'rwa_member'>().notNull(),
  status: text('status').$type<'new' | 'contacted' | 'done' | 'rejected'>().notNull().default('new'),
  ...timestamps,
});

export const memberships = pgTable('memberships', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  unitId: uuid('unit_id'),
  role: text('role').$type<MembershipRole>().notNull(),
  adminRoles: text('admin_roles')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  status: text('status').$type<MembershipStatus>().notNull(),
  verificationMethod: text('verification_method'),
  requestedMethod: text('requested_method').$type<VerificationPath>(),
  verifiedAt: ts('verified_at'),
  decidedBy: uuid('decided_by'),
  decisionReason: text('decision_reason'),
  consentAt: ts('consent_at'),
  endedAt: ts('ended_at'),
  joinedVia: text('joined_via'),
  invitedBy: uuid('invited_by'),
  inviteRef: text('invite_ref'),
  ...timestamps,
});

// ---------- Analytics (BE-17, TR-DATA-01) ----------
export const analyticsEvents = pgTable('analytics_events', {
  eventId: uuid('event_id').primaryKey(),
  eventName: text('event_name').notNull(),
  eventTs: ts('event_ts').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  anonUserId: text('anon_user_id').notNull(),
  nbhdId: uuid('nbhd_id'),
  platform: text('platform'),
  appVersion: text('app_version'),
  locale: text('locale'),
  catalogueVersion: integer('catalogue_version').notNull(),
  props: jsonb('props').$type<Record<string, unknown>>().notNull().default({}),
});

// ---------- Household (RES-13, BE-09) ----------
export const HOUSEHOLD_RELATIONS = [
  'spouse',
  'father',
  'mother',
  'son',
  'daughter',
  'brother',
  'sister',
  'grandparent',
  'grandchild',
  'other',
] as const;
export type HouseholdRelation = (typeof HOUSEHOLD_RELATIONS)[number];

export const householdInvites = pgTable('household_invites', {
  id: uuid('id').primaryKey(),
  code: text('code').notNull(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  membershipId: uuid('membership_id').notNull(),
  invitedBy: uuid('invited_by').notNull(),
  name: text('name').notNull(),
  relation: text('relation').$type<HouseholdRelation>().notNull(),
  senior: boolean('senior').notNull().default(false),
  status: text('status').$type<'open' | 'accepted' | 'cancelled'>().notNull().default('open'),
  expiresAt: ts('expires_at').notNull(),
  acceptedBy: uuid('accepted_by'),
  acceptedMembershipId: uuid('accepted_membership_id'),
  acceptedAt: ts('accepted_at'),
  ...timestamps,
});

export const vouchRequests = pgTable('vouch_requests', {
  id: uuid('id').primaryKey(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  membershipId: uuid('membership_id').notNull(),
  requesterUserId: uuid('requester_user_id').notNull(),
  voucherUserId: uuid('voucher_user_id').notNull(),
  voucherMembershipId: uuid('voucher_membership_id').notNull(),
  voucherUnitId: uuid('voucher_unit_id'),
  status: text('status').$type<VouchStatus>().notNull(),
  decidedAt: ts('decided_at'),
  ...timestamps,
});

// ---------- Uploads ----------
export type UploadPurpose =
  | 'verification_document'
  | 'notice_attachment'
  | 'post_photo'
  | 'post_voice'
  | 'rwa_claim_proof'
  | 'complaint_photo';
export type UploadStatus = 'waiting' | 'attached' | 'deleted';

export const uploads = pgTable('uploads', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose').$type<UploadPurpose>().notNull(),
  bucket: text('bucket').$type<'documents'>().notNull(),
  objectKey: text('object_key').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  status: text('status').$type<UploadStatus>().notNull().default('waiting'),
  attachedAt: ts('attached_at'),
  deletedAt: ts('deleted_at'),
  ...timestamps,
});

export const verificationDocuments = pgTable('verification_documents', {
  id: uuid('id').primaryKey(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  membershipId: uuid('membership_id').notNull(),
  userId: uuid('user_id').notNull(),
  uploadId: uuid('upload_id').notNull(),
  docType: text('doc_type').$type<DocType>().notNull(),
  bucket: text('bucket').$type<'documents'>().notNull(),
  objectKey: text('object_key').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  status: text('status').$type<DocumentStatus>().notNull().default('submitted'),
  reviewedByRole: text('reviewed_by_role').$type<'rwa' | 'ops'>(),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  reason: text('reason'),
  fileDeletedAt: ts('file_deleted_at'),
  ...timestamps,
});

export const staff = pgTable('staff', {
  userId: uuid('user_id').primaryKey(),
  role: text('role').$type<'ops'>().notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  endedAt: ts('ended_at'),
});

export const staffMfa = pgTable('staff_mfa', {
  userId: uuid('user_id').primaryKey(),
  secretEnc: bytea('secret_enc').notNull(),
  confirmedAt: ts('confirmed_at'),
  lastStep: bigint('last_step', { mode: 'number' }),
  ...timestamps,
});

export type RevealReason = 'police' | 'callback' | 'safety';

export const phoneReveals = pgTable('phone_reveals', {
  id: uuid('id').primaryKey(),
  staffId: uuid('staff_id').notNull(),
  userId: uuid('user_id').notNull(),
  reason: text('reason').$type<RevealReason>().notNull(),
  note: text('note').notNull(),
  ip: inet('ip'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------- Notifications ----------
export type PushStatus = 'pending' | 'sent' | 'skipped' | 'failed';

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  type: text('type').notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  deeplink: text('deeplink'),
  data: jsonb('data').$type<Record<string, string>>().notNull().default({}),
  dedupeKey: text('dedupe_key').notNull(),
  pushStatus: text('push_status').$type<PushStatus>().notNull().default('pending'),
  pushedAt: ts('pushed_at'),
  readAt: ts('read_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const notificationPrefs = pgTable('notification_prefs', {
  userId: uuid('user_id').primaryKey(),
  categories: jsonb('categories').$type<Record<string, boolean>>().notNull().default({}),
  quietFrom: time('quiet_from').notNull().default('22:00'),
  quietTo: time('quiet_to').notNull().default('07:00'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const pushTickets = pgTable('push_tickets', {
  ticketId: text('ticket_id').primaryKey(),
  sessionId: uuid('session_id').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------- Notices ----------
export type NoticePriority = 'normal' | 'important' | 'urgent';
export type NoticeCategory = 'general' | 'event' | 'maintenance';
export type NoticeScope = 'all' | 'blocks' | 'owners' | 'tenants';

export interface NoticeAttachment {
  upload_id: string;
  name: string;
  bucket: 'documents';
  object_key: string;
  content_type: string;
  size_bytes: number;
}

export const notices = pgTable('notices', {
  id: uuid('id').primaryKey(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  authorId: uuid('author_id').notNull(),
  authorRole: text('author_role').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  priority: text('priority').$type<NoticePriority>().notNull(),
  category: text('category').$type<NoticeCategory>().notNull().default('general'),
  audienceScope: text('audience_scope').$type<NoticeScope>().notNull(),
  audienceBlockIds: uuid('audience_block_ids')
    .array()
    .notNull()
    .default(sql`'{}'::uuid[]`),
  pinned: boolean('pinned').notNull().default(false),
  attachments: jsonb('attachments').$type<NoticeAttachment[]>().notNull().default([]),
  status: text('status').$type<'draft' | 'published'>().notNull(),
  publishedAt: ts('published_at'),
  expiresAt: ts('expires_at'),
  pushRemindedAt: ts('push_reminded_at'),
  smsSentAt: ts('sms_sent_at'),
  smsSentBy: text('sms_sent_by').$type<'rwa' | 'auto'>(),
  ...timestamps,
  deletedAt: ts('deleted_at'),
});

export const noticeRecipients = pgTable(
  'notice_recipients',
  {
    noticeId: uuid('notice_id').notNull(),
    neighbourhoodId: uuid('neighbourhood_id').notNull(),
    unitId: uuid('unit_id').notNull(),
    blockPlaceId: uuid('block_place_id'),
  },
  (t) => [primaryKey({ columns: [t.noticeId, t.unitId] })],
);

export const noticeReads = pgTable(
  'notice_reads',
  {
    noticeId: uuid('notice_id').notNull(),
    userId: uuid('user_id').notNull(),
    neighbourhoodId: uuid('neighbourhood_id').notNull(),
    unitId: uuid('unit_id'),
    readAt: ts('read_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.noticeId, t.userId] })],
);

export type SmsVendor = 'console' | 'memory' | 'messagecentral' | 'msg91';
export type SmsStatus = 'sending' | 'sent' | 'delivered' | 'failed' | 'no_receipt';

/** Notice SMS, one row per attempt (attempt 2 = fallback vendor). Staff mode only. */
export const smsMessages = pgTable('sms_messages', {
  id: uuid('id').primaryKey(),
  purpose: text('purpose').$type<'notice'>().notNull(),
  noticeId: uuid('notice_id').notNull(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  userId: uuid('user_id').notNull(),
  attempt: integer('attempt').notNull(),
  vendor: text('vendor').$type<SmsVendor>().notNull(),
  providerRef: text('provider_ref'),
  status: text('status').$type<SmsStatus>().notNull().default('sending'),
  error: text('error'),
  createdAt: ts('created_at').notNull().defaultNow(),
  sentAt: ts('sent_at'),
  receiptAt: ts('receipt_at'),
});

// ---------- Feed ----------
export type PostCategory = 'question' | 'info' | 'recommendation' | 'general';
export type ContentStatus = 'active' | 'hidden' | 'removed';
export type ReactionType = 'helpful' | 'thanks';

/** A photo or voice note on a post, kept in private storage. */
export interface PostFile {
  upload_id: string;
  bucket: 'documents';
  object_key: string;
  content_type: string;
  size_bytes: number;
}

export const posts = pgTable('posts', {
  id: uuid('id').primaryKey(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  authorId: uuid('author_id').notNull(),
  category: text('category').$type<PostCategory>().notNull(),
  body: text('body').notNull().default(''),
  media: jsonb('media').$type<PostFile[]>().notNull().default([]),
  voice: jsonb('voice').$type<PostFile | null>(),
  helpfulCount: integer('helpful_count').notNull().default(0),
  thanksCount: integer('thanks_count').notNull().default(0),
  commentCount: integer('comment_count').notNull().default(0),
  status: text('status').$type<ContentStatus>().notNull().default('active'),
  editedAt: ts('edited_at'),
  removedBy: uuid('removed_by'),
  ...timestamps,
});

export const postComments = pgTable('post_comments', {
  id: uuid('id').primaryKey(),
  postId: uuid('post_id').notNull(),
  neighbourhoodId: uuid('neighbourhood_id').notNull(),
  authorId: uuid('author_id').notNull(),
  parentId: uuid('parent_id'),
  body: text('body').notNull(),
  status: text('status').$type<ContentStatus>().notNull().default('active'),
  removedBy: uuid('removed_by'),
  ...timestamps,
});

export const postReactions = pgTable(
  'post_reactions',
  {
    postId: uuid('post_id').notNull(),
    userId: uuid('user_id').notNull(),
    neighbourhoodId: uuid('neighbourhood_id').notNull(),
    type: text('type').$type<ReactionType>().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] })],
);

// ---------- Moderation ----------
export type ReportContentType = 'post' | 'comment' | 'user';
export type ReportReason = 'spam' | 'abuse' | 'privacy' | 'fake' | 'safety' | 'other';

export const userBlocks = pgTable(
  'user_blocks',
  {
    blockerId: uuid('blocker_id').notNull(),
    blockedId: uuid('blocked_id').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] })],
);

export const moderationItems = pgTable('moderation_items', {
  id: uuid('id').primaryKey(),
  contentType: text('content_type').$type<ReportContentType>().notNull(),
  contentId: uuid('content_id').notNull(),
  neighbourhoodId: uuid('neighbourhood_id'),
  status: text('status').$type<'open' | 'resolved'>().notNull().default('open'),
  topReason: text('top_reason').$type<ReportReason>().notNull(),
  reportCount: integer('report_count').notNull().default(0),
  dueAt: ts('due_at').notNull(),
  decision: text('decision'),
  resolvedBy: uuid('resolved_by'),
  resolvedAt: ts('resolved_at'),
  ...timestamps,
});

export const reports = pgTable('reports', {
  id: uuid('id').primaryKey(),
  reporterId: uuid('reporter_id').notNull(),
  contentType: text('content_type').$type<ReportContentType>().notNull(),
  contentId: uuid('content_id').notNull(),
  neighbourhoodId: uuid('neighbourhood_id'),
  reason: text('reason').$type<ReportReason>().notNull(),
  note: text('note'),
  moderationItemId: uuid('moderation_item_id').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// ---------- Platform ----------
export const outbox = pgTable('outbox', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  topic: text('topic').notNull(),
  key: text('key').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  publishedAt: ts('published_at'),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    scope: text('scope').notNull(),
    key: uuid('key').notNull(),
    requestHash: bytea('request_hash').notNull(),
    status: text('status').$type<'processing' | 'done'>().notNull(),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] })],
);

export const processedEvents = pgTable(
  'processed_events',
  {
    consumer: text('consumer').notNull(),
    eventId: text('event_id').notNull(),
    processedAt: ts('processed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.consumer, t.eventId] })],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').notNull(),
    actorId: uuid('actor_id'),
    actorType: text('actor_type').$type<'user' | 'admin' | 'system'>().notNull(),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    reason: text('reason'),
    ip: inet('ip'),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.id, t.at] })],
);
