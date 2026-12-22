// Response shapes from the backend Swagger (/docs). Keep in step with backend/src/modules/*/schemas.ts.

export type LocalText = { en: string; hi?: string }
export type Occupancy = 'owner' | 'tenant' | 'family'
export type Method = 'vouch' | 'rwa_approval'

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
  // null until those backend modules exist; the cards stay hidden.
  last_notice: null
  collections: null
  complaints: null
  colony_status: null
  plan: null
}

export type Block = { id: string; name: LocalText }

export type DecideResult = { updated: number; failed: { id: string; reason: 'not_found' | 'not_pending' }[] }
