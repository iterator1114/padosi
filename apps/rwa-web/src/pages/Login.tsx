import { useEffect, useRef, useState } from 'react'
import { ApiError, auth } from '../api/client'
import checkIcon from '../assets/icons/check-circle-login.svg'
import { useI18n } from '../i18n'
import { useSession } from '../session'
import { AppIcon, Button, ErrorText, Icon } from '../ui'

/** RWA-01 Admin login: phone number, then the 6-digit SMS code. */
export function Login() {
  const { t, lang, setLang } = useI18n()
  return (
    <div className="flex min-h-full">
      {/* The brand panel only fits on a desktop; phones get the logo above the card. */}
      <section className="bg-brand hidden w-[600px] shrink-0 flex-col px-16 py-14 text-white lg:flex">
        <div className="flex items-center gap-3">
          <AppIcon />
          <p className="text-h2">Padosi</p>
        </div>
        <div className="flex-1" />
        <h1 className="text-hero max-w-[440px]">{t('hero')}</h1>
        <ul className="mt-8 flex flex-col gap-4">
          {(['point_approve', 'point_notices', 'point_collect'] as const).map((k) => (
            <li key={k} className="text-body flex items-center gap-3">
              <Icon src={checkIcon} />
              {t(k)}
            </li>
          ))}
        </ul>
        <div className="flex-1" />
        <p className="text-caption text-white/70">{t('made_for')}</p>
      </section>

      <section className="relative flex flex-1 flex-col items-center justify-center gap-6 px-4 py-16 sm:p-8">
        <button
          onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
          className="text-label text-brand-ink absolute top-5 right-4 cursor-pointer sm:top-6 sm:right-8"
        >
          {lang === 'en' ? 'हिंदी' : 'English'}
        </button>
        <div className="flex items-center gap-3 lg:hidden">
          <AppIcon />
          <p className="text-h2 text-brand-ink">Padosi</p>
        </div>
        <div className="bg-surface border-line shadow-card flex w-full max-w-[440px] flex-col gap-5 rounded-3xl border p-6 sm:p-9">
          <LoginForm />
          <div className="border-line border-t" />
          <p className="text-caption text-ink-2">{t('resident_hint')}</p>
          {/* TODO: link to the support page once Padosi has one. */}
          <p className="text-label text-brand-ink">{t('trouble')}</p>
        </div>
      </section>
    </div>
  )
}

function LoginForm() {
  const { t, err } = useI18n()
  const { load } = useSession()
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState<{ id: string; resendAt: number } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const codeRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!otp) return
    codeRef.current?.focus()
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [otp])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    } finally {
      setBusy(false)
    }
  }

  const sendOtp = () =>
    run(async () => {
      const r = await auth.requestOtp(phone)
      setOtp({ id: r.otp_session_id, resendAt: Date.now() + r.resend_after_s * 1000 })
      setNow(Date.now())
      setCode('')
    })

  const verify = (value: string) =>
    run(async () => {
      await auth.verifyOtp(otp!.id, value)
      await load()
    })

  if (!otp) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (phone.length === 10) void sendOtp()
        }}
        className="flex flex-col gap-5"
      >
        <div>
          <h1 className="text-h1">{t('admin_login')}</h1>
          <p className="text-body text-ink-2 mt-1">{t('login_sub')}</p>
        </div>
        <label className="flex flex-col gap-2">
          <span className="text-label">{t('mobile')}</span>
          <span className="border-brand flex items-center gap-2 rounded-xl border-[1.5px] px-3.5 py-3">
            <span className="text-body-strong">+91</span>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="tel-national"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className="text-body min-w-0 flex-1 outline-none"
              placeholder="98765 43210"
            />
          </span>
        </label>
        {error && <ErrorText>{error}</ErrorText>}
        <Button full type="submit" busy={busy} disabled={phone.length !== 10}>
          {t('send_otp')}
        </Button>
      </form>
    )
  }

  const wait = Math.max(0, Math.ceil((otp.resendAt - now) / 1000))
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (code.length === 6) void verify(code)
      }}
      className="flex flex-col gap-5"
    >
      <div>
        <h1 className="text-h1">{t('enter_otp')}</h1>
        <p className="text-body text-ink-2 mt-1">
          {t('otp_sent_to')} +91 {phone.slice(0, 5)} {phone.slice(5)} ·{' '}
          <button
            type="button"
            onClick={() => setOtp(null)}
            className="text-label text-brand-ink cursor-pointer"
          >
            {t('change_number')}
          </button>
        </p>
      </div>
      <input
        ref={codeRef}
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={t('enter_otp')}
        value={code}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6)
          setCode(v)
          if (v.length === 6 && !busy) void verify(v)
        }}
        className="border-brand text-amount rounded-xl border-[1.5px] px-3.5 py-2 text-center tracking-[0.5em] outline-none"
      />
      {error && <ErrorText>{error}</ErrorText>}
      <Button full type="submit" busy={busy} disabled={code.length !== 6}>
        {t('verify')}
      </Button>
      <p className="text-caption text-ink-2 text-center">
        {wait > 0 ? (
          `${t('resend_in')} ${wait}${t('seconds')}`
        ) : (
          <button
            type="button"
            onClick={() => void sendOtp()}
            className="text-label text-brand-ink cursor-pointer"
          >
            {t('resend')}
          </button>
        )}
      </p>
    </form>
  )
}
