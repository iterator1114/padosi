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
  verification_method: Method | 'founding' | null
  verified_by: string | null
  reason: string | null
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
  complaints: null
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
