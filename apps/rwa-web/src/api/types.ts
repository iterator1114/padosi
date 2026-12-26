// Response shapes from the backend Swagger (/docs). Keep in step with backend/src/modules/*/schemas.ts.

export type LocalText = { en: string; hi?: string }
export type Occupancy = 'owner' | 'tenant' | 'family'
export type Method = 'vouch' | 'rwa_approval' | 'document'
export type DocType = 'electricity_bill' | 'rent_agreement' | 'id_with_address'

export type Tokens = { access_token: string; refresh_token: string; expires_in: number }

export type Membership = {
  id: string
  neighbourhood_id: string
  colony: LocalText
  area: LocalText | null
  city: LocalText | null
  block: LocalText | null
  unit_label: string | null
  role: Occupancy
  admin_roles: string[]
  status: 'pending' | 'verified' | 'rejected' | 'expired' | 'ended'
  requested_at: string
}

export type Me = {
  id: string
  name: string | null
  locale: string
  memberships: Membership[]
  /** On the Padosi team: may open the console at /ops. */
  is_staff: boolean
}

/** A row of Approvals / Members (GET /v1/neighbourhoods/{id}/memberships). */
export type MemberRow = {
  id: string
  name: string | null
  unit_label: string | null
  block: LocalText | null
  role: Occupancy
  phone_masked: string | null
  requested_at: string
  verified_at: string | null
  requested_method: Method | null
  vouch_count: number
  /** The document waiting for review (Proof column). null = none. */
  document: { id: string; doc_type: DocType } | null
}

export type MembersPage = { total: number; items: MemberRow[]; next_cursor: string | null }

export type MemberDetail = MemberRow & {
  status: Membership['status']
  admin_roles: string[]
  verification_method: Method | 'founding' | 'household' | null
  verified_by: string | null
  reason: string | null
  /** The other verified people in the same flat. */
  household: Flatmate[]
}

export type Relation =
  | 'spouse'
  | 'father'
  | 'mother'
  | 'son'
  | 'daughter'
  | 'brother'
  | 'sister'
  | 'grandparent'
  | 'grandchild'
  | 'other'

export type Flatmate = {
  membership_id: string
  name: string | null
  role: Occupancy
  relation: Relation | null
  senior: boolean
}

export type Dashboard = {
  colony: {
    id: string
    name: LocalText
    area: LocalText | null
    city: LocalText | null
    families: number
    people: number
    owners: number
    tenants: number
  }
  me: { admin_roles: string[] }
  approvals: { pending: number; waiting_over_2_days: number; items: MemberRow[] }
  /** The newest sent notice (Last notice card). null = none sent yet. */
  last_notice: LastNotice | null
  // null until those backend modules exist; the cards stay hidden.
  collections: null
  /** Open or in progress, and how many of those are past their time limit (sidebar badge). */
  complaints: { open: number; overdue: number } | null
  colony_status: null
  plan: null
}

export type Block = { id: string; name: LocalText }

export type DecideResult = { updated: number; failed: { id: string; reason: 'not_found' | 'not_pending' }[] }

/** GET /v1/neighbourhoods/{id}/verification-documents/{documentId}. The url works for 5 minutes. */
export type DocumentView = {
  url: string
  expires_at: string
  doc_type: DocType
  content_type: 'image/jpeg' | 'image/png' | 'application/pdf'
  submitted_at: string
  /** Verified members of the same flat ("No other owner on C-207"). */
  same_flat: { name: string | null; role: Occupancy; verified_at: string | null }[]
}

export type DocumentDecideResult = {
  document_status: 'approved' | 'rejected' | 'closed'
  membership_status: 'pending' | 'verified' | 'rejected'
}

/** GET /v1/admin/verification-documents (Padosi team). */
export type OpsQueueItem = {
  id: string
  doc_type: DocType
  content_type: DocumentView['content_type']
  submitted_at: string
  due_at: string
  colony: { id: string; name: LocalText }
  resident: {
    membership_id: string
    name: string | null
    unit_label: string | null
    block: LocalText | null
    role: Occupancy
  }
}

export type OpsQueue = { total: number; items: OpsQueueItem[]; next_cursor: string | null }

/** GET /v1/me/notifications. title and body come in the user's language at the time it was sent. */
export type NotificationItem = {
  id: string
  /** e.g. rwa.join_requested, verification.verified, account.new_login */
  type: string
  category: 'safety' | 'account' | 'verification' | 'rwa' | 'notices' | 'complaints' | 'feed'
  title: string
  body: string | null
  deeplink: string | null
  read: boolean
  created_at: string
}

export type Inbox = { data: NotificationItem[]; unread_count: number; next_cursor: string | null }

// ---------------------------------------------------------------- notices (Figma RWA-06, RWA-07)

export type NoticePriority = 'normal' | 'important' | 'urgent'
export type NoticeCategory = 'general' | 'event' | 'maintenance'
export type NoticeScope = 'all' | 'blocks' | 'owners' | 'tenants'

export type LastNotice = {
  id: string
  title: string
  priority: NoticePriority
  published_at: string
  recipients: number
  read: number
  read_percent: number
}

/** A row of GET /v1/neighbourhoods/{id}/admin/notices: drafts and sent notices. */
export type AdminNotice = {
  id: string
  title: string
  priority: NoticePriority
  category: NoticeCategory
  pinned: boolean
  status: 'draft' | 'published'
  /** Past "Show until", or taken down. */
  expired: boolean
  published_at: string | null
  expires_at: string | null
  updated_at: string
  recipients: number
  read: number
  read_percent: number
}

export type AdminNotices = { data: AdminNotice[]; next_cursor: string | null }

/** GET /v1/notices/{id}. Attachment urls work for 5 minutes. */
export type NoticeView = {
  id: string
  neighbourhood_id: string
  title: string
  body: string
  priority: NoticePriority
  category: NoticeCategory
  pinned: boolean
  status: 'draft' | 'published'
  audience: { scope: NoticeScope; block_ids: string[] }
  author: { colony: LocalText; role: string }
  attachments: {
    name: string
    content_type: string
    size_bytes: number
    url: string | null
    expires_at: string | null
  }[]
  published_at: string | null
  expires_at: string | null
  expired: boolean
  read: boolean
  recipients: number
  read_percent: number
}

/** GET /v1/notices/{id}/reads. Counts are homes (families), not people. */
export type NoticeReads = {
  total: number
  read: number
  read_percent: number
  by_block: {
    block_id: string | null
    block: LocalText | null
    total: number
    read: number
    read_percent: number
  }[]
  unread_count: number
  unread: { unit_id: string; unit_label: string; block: LocalText | null; name: string | null }[]
  /** The "Remind" button (BE-35): app reminder for normal/important, one SMS round for urgent. */
  reminders: {
    push_sent_at: string | null
    push_next_at: string | null
    sms_available: boolean
    sms_sent_at: string | null
    sms_sent_by: 'rwa' | 'auto' | null
    sms: { sent: number; delivered: number; failed: number } | null
  }
}

export type NoticeSaved = { id: string; status: 'draft' | 'published'; recipients: number }

/** POST /v1/uploads: PUT the file to upload_url with exactly these headers. */
export type UploadLink = {
  upload_id: string
  upload_url: string
  method: 'PUT'
  headers: { 'Content-Type': string }
  expires_at: string
}

// ---------------------------------------------------------------- Colony Status (RWA-08)

export type StatusKind = 'power' | 'water' | 'gas' | 'internet' | 'lift' | 'other'
export type StatusState = 'ok' | 'issue' | 'restored'

/** GET /v1/neighbourhoods/{id}/status, `current[]`: latest report per kind from the last 6 hours. */
export type StatusItem = {
  id: string
  kind: StatusKind
  state: StatusState
  eta: string | null
  note: string | null
  confirm_count: number
  confirmed: boolean
  i_confirmed: boolean
  can_confirm: boolean
  by_rwa: boolean
  updated_at: string
  expires_at: string
}

export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export type Timing = { id: string; label: string; time: string; days: Day[]; remind: boolean }

export type ColonyStatus = {
  current: StatusItem[]
  history: { kind: StatusKind; state: StatusState; by_rwa: boolean; at: string }[]
  timings: Timing[]
  following: StatusKind[]
}

export type StatusSaved = { id: string; merged: boolean; state: StatusState }

/** GET / PUT /v1/neighbourhoods/{id}/timings */
export type Timings = { data: Timing[]; updated_at: string | null; can_edit: boolean }

// ---------------------------------------------------------------- Essentials (RWA-14)

export type EssentialCategory =
  'emergency' | 'police' | 'medical' | 'helpline' | 'utility' | 'rwa' | 'security' | 'other'

export type Essential = {
  id: string
  category: EssentialCategory
  name: string
  phone: string
  is_default: boolean
}

/** GET / PUT /v1/neighbourhoods/{id}/essentials?lang= */
export type Essentials = {
  data: Essential[]
  edited: boolean
  updated_at: string | null
  can_edit: boolean
}

// ---------------------------------------------------------------- RWA admin claim (RWA-02, CON-05)

export type ClaimPosition = 'president' | 'secretary' | 'treasurer' | 'committee_member'
export type ClaimStatus = 'pending_ops' | 'approved' | 'rejected'

/** GET /v1/rwa/claims/mine, newest first. */
export type MyClaim = {
  id: string
  neighbourhood_id: string
  colony: LocalText
  position: ClaimPosition
  status: ClaimStatus
  reason: string | null
  created_at: string
  decided_at: string | null
}
export type MyClaims = { data: MyClaim[] }
export type ClaimCreated = { claim_id: string; status: 'pending_ops' }

/** GET /v1/admin/rwa-claims (Padosi team). */
export type ClaimQueueItem = {
  id: string
  colony: { id: string; name: LocalText }
  claimant: {
    user_id: string
    name: string | null
    phone_masked: string | null
    unit_label: string | null
    block: LocalText | null
    home_status: 'pending' | 'verified'
  }
  position: ClaimPosition
  status: ClaimStatus
  files: number
  member_phones: number
  /** Other open claims for this colony: more than 0 is a dispute. */
  other_claims: number
  /** Admins the colony has now: more than 0 is a change of committee. */
  current_admins: number
  reason: string | null
  created_at: string
  decided_at: string | null
}
export type ClaimQueue = { data: ClaimQueueItem[]; next_cursor: string | null }

/** GET /v1/admin/rwa-claims/{id}: opening it is in the audit log. */
export type ClaimDetail = ClaimQueueItem & {
  claimant_phone: string | null
  member_phones_full: string[]
  proof: { url: string; content_type: string; expires_at: string }[]
  others: { id: string; name: string | null; position: ClaimPosition; created_at: string }[]
}

/** RWA-14 Colony settings: GET/PATCH /neighbourhoods/{id}/settings. */
export type Position = 'president' | 'secretary' | 'treasurer' | 'committee_member'
export type CommitteeMember = {
  membership_id: string
  name: string | null
  flat: string | null
  block: LocalText | null
  admin_roles: string[]
  is_me: boolean
}
export type ColonySettings = {
  colony: { id: string; name: LocalText; area: LocalText | null; city: LocalText | null; families: number }
  committee: CommitteeMember[]
  /** false only after taking yourself off the committee: leave the dashboard. */
  can_edit: boolean
}

/** Padosi team: GET/PATCH /v1/admin/config (what GET /v1/config gives the app). */
export type AppConfig = {
  min_supported_version: string
  recommended_version: string
  update: { size_mb: number | null; whats_new: LocalText[] }
  grievance: { name: string; email: string; reply_days: number } | null
  updated_at: string
  updated_by: string | null
}

/** Padosi team: GET /v1/admin/legal, POST /v1/admin/legal/{page}. */
export type LegalPageName = 'guidelines' | 'privacy' | 'terms'
export type AdminLegalPage = {
  page: LegalPageName
  /** 0 = never published. */
  version: number
  title: LocalText | null
  body: LocalText | null
  note: string | null
  published_at: string | null
  published_by: string | null
}
export type AdminLegal = { pages: AdminLegalPage[]; terms_version: string }
export type PublishResult = {
  page: LegalPageName
  version: number
  published_at: string
  terms_version: string
}

/** CON-14 App banner & broadcast: /v1/admin/banners. */
export type BannerSeverity = 'info' | 'warning' | 'outage'
export type AppBanner = {
  id: string
  severity: BannerSeverity
  text: LocalText
  /** null = all colonies. */
  neighbourhood: { id: string; name: LocalText } | null
  hide_at: string
  notify_rwa: boolean
  created_at: string
  created_by: string | null
  ended_at: string | null
  ended_by: string | null
  live: boolean
  minutes: number
}
export type BannerList = { live: AppBanner[]; history: AppBanner[] }
export type OpsColony = { id: string; name: LocalText; status: string }

/** CON-02 Activation funnel: /v1/admin/analytics/funnel. Each person counted once per step. */
export type FunnelStepKey = 'signed_up' | 'colony_chosen' | 'verified' | 'active_this_week'
export type Funnel = {
  from: string
  to: string
  neighbourhood_id: string | null
  steps: { key: FunnelStepKey; users: number; pct_of_start: number; drop_off_pct: number | null }[]
}

/** CON-13 Audit log: /v1/admin/audit-log. Secrets inside before / after come as •••. */
export type AuditEntry = {
  id: string
  at: string
  actor: {
    id: string | null
    name: string | null
    kind: 'team' | 'rwa' | 'resident' | 'system'
    role: string | null
  }
  action: string
  target: {
    type: string | null
    id: string | null
    /** A person's name, a flag key, a legal page. */
    name: string | null
    /** "u_8f21c", "p_55a1", "#214" */
    ref: string | null
    place: LocalText | null
    /** Flags and banners: country, cohort, city, neighbourhood. */
    scope: string | null
  }
  reason: string | null
  ip: string | null
  before: unknown
  after: unknown
}
export type AuditList = {
  data: AuditEntry[]
  total: number
  next_cursor: string | null
  team: { id: string; name: string | null; role: string }[]
}

/** CON-12 Feature flags: /v1/admin/feature-flags. The most specific rule wins; no rule = off. */
export type FlagScope = 'country' | 'city' | 'cohort' | 'neighbourhood'
export type FlagRule = {
  scope: FlagScope
  /** country: 'IN' · cohort: 'pilot' | 'live' · city / neighbourhood: its id */
  scope_id: string
  name: LocalText | null
  enabled: boolean
  updated_at: string
  updated_by: string | null
}
export type FeatureFlag = {
  key: string
  description: LocalText
  locked: boolean
  rules: FlagRule[]
  /** Pilot and live colonies where it is on, out of all of them. */
  reach: { on: number; of: number }
  updated_at: string
  updated_by: string | null
}
export type FlagList = {
  data: FeatureFlag[]
  targets: {
    cohorts: ('pilot' | 'live')[]
    cities: { id: string; name: LocalText }[]
    colonies: { id: string; name: LocalText; status: 'pilot' | 'live'; city_id: string | null }[]
  }
}

/** CON-01 console login: /v1/admin/mfa. */
export type MfaStatus = { enrolled: boolean; verified_until: string | null; phone_masked: string }
export type MfaSetup = { secret: string; otpauth_uri: string }

/** CON-10 User lookup: /v1/admin/users. */
export type OpsUserStatus = 'active' | 'suspended' | 'banned'
export type OpsHome = {
  membership_id: string
  colony: { id: string; name: LocalText }
  block: LocalText | null
  unit_label: string | null
  role: Occupancy
  status: 'pending' | 'verified'
  admin_roles: string[]
}
export type OpsUserItem = {
  id: string
  short_id: string
  name: string | null
  phone_masked: string
  status: OpsUserStatus
  joined_at: string
  home: OpsHome | null
}
export type OpsUser = {
  id: string
  short_id: string
  name: string | null
  locale: string
  joined_at: string
  status: OpsUserStatus
  restricted_until: string | null
  restricted_reason: string | null
  phone_masked: string
  homes: OpsHome[]
  roles: ('resident' | 'worker')[]
  active_mode: 'resident' | 'worker' | null
  devices: {
    active: number
    items: {
      platform: 'android' | 'ios' | 'web'
      model: string | null
      app_version: string | null
      last_seen_at: string | null
    }[]
  }
  reports_against: number
  is_staff: boolean
  reveals_left_today: number
}
export type RevealReason = 'police' | 'callback' | 'safety'
export type Revealed = { phone: string; visible_for_s: number; reveals_left_today: number }

/** Colonies in the Padosi team console (Figma CON-03, CON-04). */
export type SetupStatus = 'setup' | 'pilot' | 'live' | 'paused'
export type ColonyItem = {
  id: string
  name: LocalText
  area: LocalText | null
  city: LocalText | null
  pincode: string | null
  status: SetupStatus
  kind: 'gated' | 'open'
  units: number
  residents: number
  verified: number
  admins: number
  open_claims: number
  created_at: string
}
export type ColonyDetail = ColonyItem & {
  languages: ('en' | 'hi')[]
  location: { lat: number; lng: number } | null
  has_polygon: boolean
  polygon: { type: 'MultiPolygon'; coordinates: number[][][][] } | null
  blocks: { id: string; name: LocalText; units: number }[]
  launched_at: string | null
  created_by: { id: string; name: string | null } | null
  verified_homes: number
  pending: number
  pending_over_sla: number
  rwa_admins: { user_id: string; name: string | null; roles: string[] }[]
  joins_from_link: number
  invite_code: string
  invite_url: string
  poster_pdf_url: string
  claim_url: string
}
export type City = {
  id: string
  name: LocalText
  center: { lat: number; lng: number } | null
  colonies: number
}
export type UnitRow = { block?: string | null; label: string; type?: 'flat' | 'house' | 'shop' | 'plot' }
export type ColonyCreated = {
  id: string
  invite_code: string
  invite_url: string
  units_imported: number
  blocks_created: number
  warnings: { overlaps: { id: string; name: LocalText }[]; pin_outside: boolean }
}

/** RWA-12 Complaint inbox: GET /v1/neighbourhoods/{id}/tickets. */
export type ComplaintCategory =
  'water' | 'lift' | 'electricity' | 'garbage' | 'parking' | 'security' | 'other'
export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'closed'
export type ComplaintItem = {
  id: string
  number: number
  title: string
  category: ComplaintCategory
  status: ComplaintStatus
  priority: 'low' | 'medium' | 'high' | 'critical'
  visibility: 'public' | 'private'
  location_text: string | null
  raised_by: { name: string | null; flat: string | null } | null
  is_mine: boolean
  affected_count: number
  me_too: boolean
  assignee: { name: string; role: string | null } | null
  sla_due_at: string
  overdue: boolean
  created_at: string
}
export type ComplaintList = {
  data: ComplaintItem[]
  next_cursor: string | null
  counts: { open: number; in_progress: number; resolved: number }
  assignees: { name: string; role: string | null }[]
}
export type ComplaintReport = {
  month: string
  total: number
  resolved: number
  avg_resolve_hours: number | null
}

/** RWA-13 Complaint detail: GET /v1/tickets/{id}. Photo links work for 5 minutes. */
export type ComplaintFile = { url: string | null; content_type: string; size_bytes: number }
export type ComplaintEvent = {
  id: string
  kind: 'raised' | 'seen' | 'updated' | 'resolved' | 'reopened' | 'confirmed' | 'auto_closed' | 'escalated'
  at: string
  actor: { name: string | null; roles: string[] } | null
  status: string | null
  note: string | null
  assignee: string | null
  photos: ComplaintFile[]
}
export type ComplaintDetail = ComplaintItem & {
  description: string
  photos: ComplaintFile[]
  timeline: ComplaintEvent[]
  escalated: boolean
  links_expire_at: string | null
  can_update: boolean
  can_confirm: boolean
  can_reopen: boolean
  can_upvote: boolean
}
