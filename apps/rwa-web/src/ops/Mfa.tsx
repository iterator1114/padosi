import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { renderSVG } from 'uqr'
import { api, ApiError, whenMfaNeeded } from '../api/client'
import type { MfaSetup, MfaStatus } from '../api/types'
import { fill, useI18n } from '../i18n'
import { useSession } from '../session'
import { AppIcon, Button, ErrorText, Spinner } from '../ui'

/** Until when this login passed the authenticator check (sidebar "Session ends in …"). */
const StaffSession = createContext<Date | null>(null)
export const useStaffSessionEnd = () => useContext(StaffSession)

type Gate = { kind: 'loading' } | { kind: 'code'; status: MfaStatus } | { kind: 'open'; until: Date }

/**
 * Every console page sits behind this: the 6-digit authenticator code of this login (Figma CON-01),
 * good for 8 hours. The first time, it shows a QR code to set the app up.
 */
export function StaffGate({ onForbidden, children }: { onForbidden: () => void; children: ReactNode }) {
  const [gate, setGate] = useState<Gate>({ kind: 'loading' })
  const [error, setError] = useState<string | null>(null)
  const { err } = useI18n()

  const check = useCallback(async () => {
    try {
      const s = await api<MfaStatus>('GET', '/admin/mfa')
      const until = s.verified_until ? new Date(s.verified_until) : null
      setGate(until && until.getTime() > Date.now() ? { kind: 'open', until } : { kind: 'code', status: s })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ROLE_FORBIDDEN') onForbidden()
      else setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    }
  }, [onForbidden, err])

  useEffect(() => {
    void check()
    whenMfaNeeded(() => void check())
    return () => whenMfaNeeded(() => {})
  }, [check])

  // After 8 hours the next call would fail anyway: ask for the code at the right time.
  useEffect(() => {
    if (gate.kind !== 'open') return
    const id = setTimeout(() => void check(), Math.max(0, gate.until.getTime() - Date.now()) + 1000)
    return () => clearTimeout(id)
  }, [gate, check])

  if (error)
    return (
      <Centered>
        <ErrorText>{error}</ErrorText>
      </Centered>
    )
  if (gate.kind === 'loading')
    return (
      <Centered>
        <Spinner />
      </Centered>
    )
  if (gate.kind === 'code')
    return <CodeScreen status={gate.status} onDone={(until) => setGate({ kind: 'open', until })} />
  return <StaffSession.Provider value={gate.until}>{children}</StaffSession.Provider>
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center p-4">{children}</div>
}

function CodeScreen({ status, onDone }: { status: MfaStatus; onDone: (until: Date) => void }) {
  const { t, err } = useI18n()
  const { logout } = useSession()
  const [setup, setSetup] = useState<MfaSetup | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (status.enrolled) return
    api<MfaSetup>('POST', '/admin/mfa/setup')
      .then(setSetup)
      .catch((e) => setError(err(e instanceof ApiError ? e.code : 'NETWORK')))
  }, [status.enrolled, err])

  const qr = useMemo(() => (setup ? renderSVG(setup.otpauth_uri, { border: 1 }) : null), [setup])

  async function verify(c: string) {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ verified_until: string }>('POST', '/admin/mfa/verify', { code: c })
      onDone(new Date(r.verified_until))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      const left = e instanceof ApiError ? (e.details as { attempts_left?: number }).attempts_left : undefined
      setError(
        code === 'OTP_INVALID' && left !== undefined
          ? fill(t('mfa_wrong'), { x: left })
          : code === 'RATE_LIMITED'
            ? t('mfa_locked')
            : err(code),
      )
      setCode('')
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const needSetup = !status.enrolled
  return (
    <div className="bg-canvas flex min-h-full items-center justify-center p-4 sm:p-8">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (code.length === 6) void verify(code)
        }}
        className="bg-surface border-line shadow-card flex w-full max-w-[440px] flex-col gap-[18px] rounded-3xl border p-6 sm:p-9"
      >
        <div className="flex items-center gap-3 pb-1.5">
          <AppIcon />
          <div>
            <p className="text-h2">{t('ops_brand')}</p>
            <p className="text-caption text-ink-2">{t('ops_brand_sub')}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="text-h1">{t('mfa_title')}</h1>
          <p className="text-body text-ink-2">{t('mfa_sub')}</p>
        </div>

        <Step state="done">{fill(t('mfa_step_phone'), { x: status.phone_masked })}</Step>
        {needSetup && (
          <>
            <Step state={setup ? 'done' : 'now'} strong>
              {t('mfa_step_scan')}
            </Step>
            <div className="flex flex-col items-center gap-3">
              {qr ? (
                <div
                  aria-label={t('mfa_qr')}
                  role="img"
                  className="border-line size-[184px] rounded-xl border bg-white p-2 [&>svg]:size-full"
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
              ) : (
                <Spinner />
              )}
              {setup && (
                <p className="text-caption text-ink-2 text-center">
                  {t('mfa_key')}{' '}
                  <span className="text-label text-ink font-mono break-all select-all">
                    {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
                  </span>
                </p>
              )}
            </div>
          </>
        )}
        <Step state="now" strong>
          {t('mfa_step_code')}
        </Step>

        <label className="relative flex justify-center gap-2.5">
          <input
            ref={input}
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={t('mfa_step_code')}
            value={code}
            disabled={needSetup && !setup}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 6)
              setCode(v)
              if (v.length === 6 && !busy) void verify(v)
            }}
            className="peer absolute inset-0 cursor-text opacity-0"
          />
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              aria-hidden
              className={`text-h1 bg-surface flex h-[60px] w-[52px] max-w-[14%] items-center justify-center rounded-xl ${
                i === Math.min(code.length, 5)
                  ? 'border-brand peer-focus:border-brand border-2'
                  : 'border-line border'
              }`}
            >
              {code[i] ?? ''}
            </span>
          ))}
        </label>

        {error && <ErrorText>{error}</ErrorText>}
        <Button full type="submit" busy={busy} disabled={code.length !== 6}>
          {t('mfa_verify')}
        </Button>

        <div className="flex items-center justify-between gap-3">
          <p className="text-caption text-ink-2">{t('mfa_foot')}</p>
          <button
            type="button"
            onClick={() => setLost((x) => !x)}
            className="text-label text-brand-ink shrink-0 cursor-pointer"
          >
            {t('mfa_lost')}
          </button>
        </div>
        {lost && (
          <div className="bg-canvas flex flex-col items-start gap-3 rounded-xl p-4">
            <p className="text-body">{t('mfa_lost_help')}</p>
            <Button kind="secondary" type="button" onClick={() => void logout()}>
              {t('log_out')}
            </Button>
          </div>
        )}
      </form>
    </div>
  )
}

function Step({ state, strong, children }: { state: 'done' | 'now'; strong?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      {state === 'done' ? (
        <span
          aria-hidden
          className="bg-success mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path
              d="M2.5 6.2 5 8.5l4.5-5"
              stroke="white"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      ) : (
        <span
          aria-hidden
          className="border-accent bg-accent-subtle mt-0.5 size-5 shrink-0 rounded-full border-2"
        />
      )}
      <p className={strong ? 'text-body-strong' : 'text-body'}>{children}</p>
    </div>
  )
}

/** "7 h 40 min" until the end of the 8-hour check. */
export function SessionLeft() {
  const until = useStaffSessionEnd()
  const { t } = useI18n()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  if (!until) return null
  const mins = Math.max(0, Math.round((until.getTime() - now) / 60_000))
  const left =
    mins >= 60
      ? fill(t('mfa_h_min'), { h: Math.floor(mins / 60), m: mins % 60 })
      : fill(t('mfa_min'), { x: mins })
  return <>{fill(t('mfa_session_ends'), { x: left })}</>
}
