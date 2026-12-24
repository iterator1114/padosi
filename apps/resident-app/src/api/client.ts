// Keep this transport independent of Expo for tests against Fastify and Node fetch.
export type Role = 'resident' | 'worker'
export type Occupancy = 'owner' | 'tenant' | 'family'
export type LocalText = { en: string; hi?: string }
export type Place = {
  id: string
  name: LocalText
  area: LocalText | null
  city: LocalText | null
  families: number
  rwa_active: boolean
}
export type Block = Pick<Place, 'id' | 'name'>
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
  status: 'pending' | 'verified' | 'ended' | 'rejected' | 'expired'
  requested_at: string
}
export type Profile = {
  id: string
  name: string | null
  about: string | null
  locale: string
  is_staff: boolean
  roles: Role[]
  active_mode: Role | null
  memberships: Membership[]
}
export type Method = 'vouch' | 'rwa_approval' | 'document'
export type DocType = 'electricity_bill' | 'rent_agreement' | 'id_with_address'
export type Proof = { type: 'image/jpeg' | 'image/png' | 'application/pdf'; bytes: ArrayBuffer }
export type Verification = {
  membership_id: string
  status: Exclude<Membership['status'], 'ended'>
  method: Method | 'founding' | null
  reason: string | null
  expires_at: string | null
  methods_available: Method[]
  document_blocked_until: string | null
  document: {
    doc_type: DocType
    status: 'submitted' | 'approved' | 'rejected' | 'closed'
    reason: string | null
    submitted_at: string
  } | null
  vouches: {
    needed: number
    confirmed: number
    items: { id: string; name: string | null; status: 'sent' | 'vouched' | 'declined' | 'expired' }[]
  }
}
export type Neighbour = { id: string; name: string | null; block: LocalText | null }
type Person = Omit<Neighbour, 'id'> & { membership_id: string; unit_label: string | null; role: Occupancy }
export type Incoming = Person & { asked_at: string }
export type VouchCard = Person & {
  status: Membership['status']
  vouch_count: number
  my_answer: Verification['vouches']['items'][number]['status'] | null
  can_vouch: boolean
  why_not: 'not_pending' | 'own_request' | 'too_new' | 'same_home' | 'monthly_limit' | null
}
type UploadLink = {
  upload_id: string
  upload_url: string
  method: 'PUT'
  headers: { 'Content-Type': string }
  expires_at: string
}
export type PutProof = (url: string, proof: Proof) => Promise<number>
export const maxProofSize = 5 * 1024 * 1024
export function vouchId(link: string) {
  return /^padosi:\/\/vouch\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(link.trim())?.[1]
}

export type Changes = {
  name?: string
  about?: string
  locale?: 'hi-IN' | 'en-IN'
  add_role?: Role
  active_mode?: Role
}
export type Session = {
  id: string
  platform: string
  current: boolean
  model: string | null
  app_version: string | null
  last_seen_at: string | null
  created_at: string
}
type Device = { device_id: string; app_version: string; platform: 'android' | 'ios' | 'web'; model?: string }
type Tokens = { access_token: string; refresh_token: string; expires_in: number }
type Saved = { refresh_token: string; rotationKey: string }
type Options = {
  base: string
  device: Device
  uuid: () => string
  fetcher?: typeof fetch
  save: (session: Saved | null) => Promise<void>
  expired: () => void
}
export class ApiError extends Error {
  code: string
  details: { attempts_left?: number; retry_after_s?: number; issues?: { path: string }[] }
  constructor(code: string, details: ApiError['details'] = {}) {
    super(code)
    this.code = code
    this.details = details
  }
}
// An explicitly empty override selects the offline demo, even in a bundled app.
export function apiTarget(override: string | undefined) {
  return (override ?? 'https://padosi-api-dev.onrender.com').trim()
}

export function apiBase(value: string, development: boolean) {
  const url = new URL(value.trim())
  const local =
    /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(
      url.hostname,
    )
  if (
    (url.protocol !== 'https:' && !(development && local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new ApiError('CONFIG')
  return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')
}
export function indianPhone(input: string) {
  const phone = input.replace(/[\s().-]/g, '').replace(/^(?:\+?91|0)(?=\d{10}$)/, '')
  return /^[6-9]\d{9}$/.test(phone) ? phone : null
}
export function createApi({ base, device, uuid, save, expired, fetcher = fetch }: Options) {
  let access: string | undefined
  let saved: Saved | null = null
  let rotating: Promise<void> | undefined
  let generation = 0
  async function clear() {
    generation++
    access = undefined
    saved = null
    try {
      await save(null)
    } finally {
      expired()
    }
  }
  async function accept(tokens: Tokens, epoch: number) {
    if (epoch !== generation || !tokens.access_token || !tokens.refresh_token)
      throw new ApiError('TOKEN_INVALID')
    const next = { refresh_token: tokens.refresh_token, rotationKey: uuid() }
    await save(next)
    if (epoch !== generation) throw new ApiError('TOKEN_INVALID')
    saved = next
    access = tokens.access_token
  }
  async function send<T>(
    method: string,
    path: string,
    body?: object,
    bearer?: string,
    key?: string,
  ): Promise<T> {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 15000)
    try {
      const response = await fetcher(base + path, {
        method,
        signal: abort.signal,
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(key ? { 'Idempotency-Key': key } : {}),
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (response.status === 204) return undefined as T
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new ApiError(result?.error?.code ?? 'SERVER', result?.error?.details ?? {})
      if (!result) throw new ApiError('SERVER')
      return result
    } catch (e) {
      if (e instanceof ApiError) throw e
      throw new ApiError('NETWORK')
    } finally {
      clearTimeout(timer)
    }
  }
  // A dropped POST response can be safely replayed with the original UUID.
  function post<T>(path: string, body: object, key = uuid(), token?: string) {
    const run = () => send<T>('POST', '/v1' + path, body, token, key)
    return run().catch((e) => {
      if (e.code === 'NETWORK') return run()
      throw e
    })
  }
  function refresh() {
    if (rotating) return rotating
    if (!saved) throw new ApiError('TOKEN_INVALID')
    const epoch = generation
    // Persist the key alongside its refresh token so an interrupted rotation is replayable.
    rotating = post<Tokens>(
      '/auth/token/refresh',
      { refresh_token: saved.refresh_token, device_id: device.device_id },
      saved.rotationKey,
    )
      .then((tokens) => accept(tokens, epoch))
      .catch(async (e) => {
        if (epoch === generation && ['TOKEN_INVALID', 'USER_RESTRICTED'].includes(e.code)) await clear()
        throw e
      })
      .finally(() => {
        rotating = undefined
      })
    return rotating
  }
  async function auth<T>(path: string, method = 'GET', body?: object): Promise<T> {
    const epoch = generation
    const key = method === 'GET' ? undefined : uuid()
    const run = (token: string) =>
      method === 'POST' ? post<T>(path, body!, key, token) : send<T>(method, '/v1' + path, body, token, key)
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = access
      if (!token || epoch !== generation) throw new ApiError('TOKEN_INVALID')
      try {
        const result = await run(token)
        if (epoch !== generation) throw new ApiError('TOKEN_INVALID')
        return result
      } catch (e) {
        if (epoch !== generation || !(e instanceof ApiError)) throw e
        if (e.code === 'TOKEN_EXPIRED' && !attempt) {
          if (access === token) await refresh()
          continue
        }
        if (access === token && ['TOKEN_INVALID', 'USER_RESTRICTED', 'TOKEN_EXPIRED'].includes(e.code))
          await clear()
        throw e
      }
    }
    throw new ApiError('TOKEN_INVALID')
  }
  // Upload directly to the signed destination. Never forward session headers to storage.
  async function submitProof(id: string, doc_type: DocType, proof: Proof, put: PutProof) {
    const size = proof.bytes.byteLength
    if (!size || size > maxProofSize || !['application/pdf', 'image/jpeg', 'image/png'].includes(proof.type))
      throw new ApiError('BAD_PROOF')
    const epoch = generation
    for (let attempt = 0; attempt < 2; attempt++) {
      const link = await auth<UploadLink>('/uploads', 'POST', {
        purpose: 'verification_document',
        content_type: proof.type,
        size,
      })
      if (
        !/^https:\/\//i.test(link.upload_url) ||
        link.method !== 'PUT' ||
        link.headers['Content-Type'] !== proof.type
      )
        throw new ApiError('UPLOAD_FAILED')
      if (!(Date.parse(link.expires_at) > Date.now())) continue
      let status: number
      try {
        status = await put(link.upload_url, proof)
      } catch {
        if (epoch !== generation) throw new ApiError('TOKEN_INVALID')
        try {
          status = await put(link.upload_url, proof)
        } catch {
          throw new ApiError('NETWORK')
        }
      }
      if (epoch !== generation) throw new ApiError('TOKEN_INVALID')
      if (status === 403) continue
      if (!(status >= 200 && status < 300)) throw new ApiError('UPLOAD_FAILED')
      return choose(id, { method: 'document', doc_type, upload_id: link.upload_id })
    }
    throw new ApiError('UPLOAD_FAILED')
  }
  function choose(
    id: string,
    body: { method: 'vouch' | 'rwa_approval' } | { method: 'document'; doc_type: DocType; upload_id: string },
  ) {
    return auth<Verification>('/me/memberships/' + encodeURIComponent(id) + '/verification', 'POST', body)
  }
  const vouchPath = (id: string) => '/memberships/' + encodeURIComponent(id) + '/vouch'
  // The server publishes to user / neighbourhood channels. Events only invalidate
  // cached data. Read the authoritative membership from /me instead of trusting a payload.
  function watch(onChange: () => void) {
    const epoch = generation
    let stopped = false
    let socket: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = 1000
    let renewed = false
    const active = () => !stopped && generation === epoch && !!access
    function schedule() {
      if (!active()) return
      timer = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30000)
    }
    function connect() {
      if (!active()) return
      const token = access!
      try {
        socket = new WebSocket(base.replace(/^http/, 'ws') + '/v1/rt?token=' + encodeURIComponent(token))
      } catch {
        schedule()
        return
      }
      socket.onmessage = ({ data }) => {
        if (!active() || typeof data !== 'string') return
        let event: unknown
        try {
          event = JSON.parse(data)?.event
        } catch {
          return
        }
        if (event === 'ready') {
          delay = 1000
          renewed = false
        } else if (typeof event === 'string') onChange()
      }
      socket.onerror = () => socket?.close()
      socket.onclose = async ({ code }) => {
        if (!active()) return
        if (code === 4401 && access === token) {
          if (renewed) return
          try {
            await refresh()
            renewed = true
          } catch {
            schedule()
            return
          }
        }
        schedule()
      }
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      socket?.close()
    }
  }
  return {
    watch,
    refresh,
    verification: () => auth<Verification>('/me/verification'),
    choose,
    submitProof,
    neighbours: (q = '') =>
      auth<{ items: Neighbour[] }>(
        '/me/verification/neighbours' + (q.trim() ? '?q=' + encodeURIComponent(q.trim()) : ''),
      ),
    requestVouches: (membership_ids: string[]) =>
      auth<Verification>('/me/vouch-requests', 'POST', { membership_ids }),
    incoming: () => auth<{ items: Incoming[] }>('/me/vouch-requests'),
    vouchCard: (id: string) => auth<VouchCard>(vouchPath(id)),
    answer: (id: string, answer: 'yes' | 'no') =>
      auth<{ vouch_count: number; status: 'pending' | 'verified' }>(vouchPath(id), 'POST', { answer }),
    async restore(session: Saved) {
      saved = session
      await refresh()
    },
    request: (phone: string) =>
      post<{ otp_session_id: string; resend_after_s: number }>('/auth/otp/request', {
        phone,
        country_code: 'IN',
        channel: 'sms',
      }),
    async verify(otp_session_id: string, code: string) {
      const epoch = generation
      const r = await post<Tokens & { is_new_user: boolean }>('/auth/otp/verify', {
        otp_session_id,
        code,
        device,
      })
      await accept(r, epoch)
      return r.is_new_user
    },
    me: () => auth<Profile>('/me'),
    update: (changes: Changes) => auth<Profile>('/me', 'PATCH', changes),
    sessions: () => auth<{ items: Session[] }>('/me/sessions'),
    revoke: (id: string) => auth<void>('/me/sessions/' + encodeURIComponent(id), 'DELETE'),
    async logout(all_devices = false) {
      await auth<void>('/auth/logout', 'POST', { all_devices })
      await clear()
    },
    forget: clear,
    search: (q: string) => auth<{ items: Place[] }>('/places/search?q=' + encodeURIComponent(q.trim())),
    blocks: (id: string) => auth<{ items: Block[] }>('/neighbourhoods/' + encodeURIComponent(id) + '/blocks'),
    requestColony: (body: {
      name: string
      city: string
      pincode: string
      requester_role: 'resident' | 'rwa_member'
    }) => auth<{ id: string }>('/neighbourhoods/founding-requests', 'POST', body),
    join: (body: {
      neighbourhood_id: string
      block_id?: string
      flat_no: string
      role: Occupancy
      consent: true
    }) => auth<{ id: string; unit_label: string; status: 'pending' }>('/me/memberships', 'POST', body),
    cancel: (id: string) => auth<void>('/me/memberships/' + encodeURIComponent(id), 'DELETE'),
    ready: () => send<{ status: string }>('GET', '/health/ready'),
    live: () => send<{ status: string }>('GET', '/health/live'),
  }
}
export type Api = ReturnType<typeof createApi>
