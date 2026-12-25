import type { Tokens } from './types'

/** Backend error codes (Swagger, "Errors"). NETWORK = no answer from the server. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly details: { retry_after_s?: number; issues?: { path: string; message: string }[] } = {},
  ) {
    super(code)
  }
}

export const API_BASE = (import.meta.env.VITE_API_URL || 'https://padosi-api-dev.onrender.com').replace(
  /\/+$/,
  '',
)
const APP_VERSION = '0.1.0'
const REFRESH_KEY = 'padosi.rwa.refresh'
const DEVICE_KEY = 'padosi.rwa.device'

/** One id per browser, sent at login and on every refresh (the backend ties the session to it). */
function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}

// The access token lives only in memory. The refresh token is kept in localStorage so a reload keeps
// the admin signed in. TODO(security): move it to an httpOnly cookie once the backend supports that.
let access: string | null = null
let refreshing: Promise<void> | null = null
let onSignedOut: () => void = () => {}

let onMfaNeeded: () => void = () => {}

export const hasSession = () => Boolean(localStorage.getItem(REFRESH_KEY))
export const whenSignedOut = (fn: () => void) => {
  onSignedOut = fn
}
/** Padosi team console: a staff call said the authenticator code of this login is needed (again). */
export const whenMfaNeeded = (fn: () => void) => {
  onMfaNeeded = fn
}

async function send<T>(
  method: string,
  path: string,
  body?: object,
  token?: string | null,
  key?: string,
): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/v1${path}`, {
      method,
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError('NETWORK')
  }
  if (res.status === 204) return undefined as T
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(json?.error?.code ?? 'SERVER', json?.error?.details ?? {})
  return json as T
}

/** POST or PATCH with an Idempotency-Key. If the answer is lost, the same request is sent once more, safely. */
async function keyed<T>(method: string, path: string, body: object, token?: string | null): Promise<T> {
  const key = crypto.randomUUID()
  try {
    return await send<T>(method, path, body, token, key)
  } catch (e) {
    if (e instanceof ApiError && e.code === 'NETWORK') return send<T>(method, path, body, token, key)
    throw e
  }
}
const post = <T>(path: string, body: object, token?: string | null) => keyed<T>('POST', path, body, token)

function keep(tokens: Tokens) {
  access = tokens.access_token
  localStorage.setItem(REFRESH_KEY, tokens.refresh_token)
}

export function signOutLocally() {
  access = null
  localStorage.removeItem(REFRESH_KEY)
  onSignedOut()
}

/** New tokens from the saved refresh token. Only one refresh runs at a time. */
export function refresh(): Promise<void> {
  refreshing ??= (async () => {
    const saved = localStorage.getItem(REFRESH_KEY)
    if (!saved) throw new ApiError('TOKEN_INVALID')
    try {
      keep(await post<Tokens>('/auth/token/refresh', { refresh_token: saved, device_id: deviceId() }))
    } catch (e) {
      if (e instanceof ApiError && ['TOKEN_INVALID', 'USER_RESTRICTED'].includes(e.code)) signOutLocally()
      throw e
    }
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

/**
 * WebSocket address for live events (wss://…/v1/rt?token=…). The server checks the token only when the
 * socket opens, and closes with 4401 when it is not valid: call refresh() and open a new one.
 */
export async function realtimeUrl(): Promise<string> {
  if (!access) await refresh()
  return `${API_BASE.replace(/^http/, 'ws')}/v1/rt?token=${encodeURIComponent(access!)}`
}

/** Signed-in call. An expired access token is refreshed once and the call repeated. */
export async function api<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: object,
): Promise<T> {
  if (!access) await refresh()
  const run = () =>
    method === 'POST' || method === 'PATCH'
      ? keyed<T>(method, path, body ?? {}, access)
      : send<T>(method, path, body, access)
  try {
    return await run()
  } catch (e) {
    if (!(e instanceof ApiError)) throw e
    if (e.code === 'TOKEN_EXPIRED') {
      await refresh()
      return run()
    }
    if (['TOKEN_INVALID', 'USER_RESTRICTED'].includes(e.code)) signOutLocally()
    if (e.code === 'MFA_REQUIRED') onMfaNeeded()
    throw e
  }
}

/** Signed-in file download (like the audit log CSV): saves it with the name the server gives. */
export async function download(path: string, fallbackName: string): Promise<void> {
  if (!access) await refresh()
  const get = () =>
    fetch(`${API_BASE}/v1${path}`, { credentials: 'omit', headers: { Authorization: `Bearer ${access}` } })
  let res: Response
  try {
    res = await get()
    if (res.status === 401) {
      await refresh()
      res = await get()
    }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('NETWORK')
  }
  if (!res.ok) {
    const json = await res.json().catch(() => null)
    const code = json?.error?.code ?? 'SERVER'
    if (code === 'MFA_REQUIRED') onMfaNeeded()
    throw new ApiError(code, json?.error?.details ?? {})
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName
  const url = URL.createObjectURL(await res.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const auth = {
  requestOtp: (phone: string) =>
    post<{ otp_session_id: string; resend_after_s: number }>('/auth/otp/request', {
      phone,
      country_code: 'IN',
      channel: 'sms',
    }),
  async verifyOtp(otpSessionId: string, code: string) {
    keep(
      await post<Tokens>('/auth/otp/verify', {
        otp_session_id: otpSessionId,
        code,
        device: { device_id: deviceId(), platform: 'web', app_version: APP_VERSION },
      }),
    )
  },
  async logout() {
    try {
      if (access || hasSession()) await api('POST', '/auth/logout', { all_devices: false })
    } catch {
      // Signed out on this browser either way.
    }
    signOutLocally()
  },
}

/** Sends a file to a storage link from POST /v1/uploads (no Padosi token: the link carries its own access). */
export async function putFile(url: string, headers: Record<string, string>, file: Blob): Promise<void> {
  let res: Response
  try {
    res = await fetch(url, { method: 'PUT', headers, body: file, credentials: 'omit' })
  } catch {
    throw new ApiError('NETWORK')
  }
  if (!res.ok) throw new ApiError('UPLOAD_FAILED')
}
