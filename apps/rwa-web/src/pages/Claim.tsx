import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, putFile } from '../api/client'
import type { ClaimCreated, ClaimPosition, Me, Membership, MyClaim, MyClaims, UploadLink } from '../api/types'
import pinIcon from '../assets/icons/map-pin.svg'
import shieldIcon from '../assets/icons/shield.svg'
import { fill, useI18n, type Key } from '../i18n'
import { useSession } from '../session'
import { AppIcon, Button, ErrorText, Icon, Spinner } from '../ui'

const POSITIONS: ClaimPosition[] = ['president', 'secretary', 'treasurer', 'committee_member']
const MAX_FILES = 3
const MAX_BYTES = 5 * 1024 * 1024
const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const PHONE_SLOTS = 3

/** 10 digits starting 6–9, after dropping spaces, dashes and a +91 / 0 in front. null when it is not a mobile number. */
const mobile = (raw: string) => {
  const d = raw.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')
  return /^[6-9]\d{9}$/.test(d) ? d : null
}

/**
 * Signed in, but not an RWA admin of any colony (Figma RWA-02 / ADM-02).
 * Open claim → "We're checking your claim". Last claim rejected → the reason and "Claim again".
 * Otherwise the claim form. Approval makes them an admin; the dashboard opens by itself.
 */
export function Claim() {
  const { state, load } = useSession()
  const { err } = useI18n()
  const [claims, setClaims] = useState<MyClaim[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [again, setAgain] = useState(false)
  const reloadedFor = useRef<string | null>(null)

  const fetchClaims = useCallback(async () => {
    try {
      setClaims((await api<MyClaims>('GET', '/rwa/claims/mine')).data)
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [])

  useEffect(() => {
    void fetchClaims()
    // The team decides within hours: check every minute while the page is open.
    const timer = setInterval(() => void fetchClaims(), 60_000)
    return () => clearInterval(timer)
  }, [fetchClaims])

  const open = claims?.find((c) => c.status === 'pending_ops') ?? null
  const latest = claims?.[0] ?? null

  // Approved: /me now has the admin role, and the app opens the dashboard.
  useEffect(() => {
    if (latest?.status === 'approved' && reloadedFor.current !== latest.id) {
      reloadedFor.current = latest.id
      void load()
    }
  }, [latest, load])

  if (state.kind !== 'ready') return null
  const homes = state.me.memberships.filter((m) => m.status === 'pending' || m.status === 'verified')

  let body: ReactNode
  if (claims === null)
    body = error ? <Retry text={err(error)} onRetry={() => void fetchClaims()} /> : <Spinner />
  else if (open) body = <Pending claim={open} />
  else if (latest?.status === 'rejected' && !again)
    body = <Rejected claim={latest} onAgain={() => setAgain(true)} />
  else if (homes.length === 0) body = <NoHome />
  else
    body = (
      <ClaimForm
        me={state.me}
        homes={homes}
        lastColony={latest?.neighbourhood_id ?? null}
        onSent={() => {
          setAgain(false)
          void fetchClaims()
        }}
      />
    )

  return (
    <div className="flex min-h-full flex-col">
      <TopBar />
      <main className="flex flex-1 items-start justify-center px-4 py-6 sm:items-center sm:px-8 sm:py-10">
        {body}
      </main>
    </div>
  )
}

function TopBar() {
  const { t, lang, setLang } = useI18n()
  const { logout } = useSession()
  return (
    <header className="bg-surface border-line flex items-center gap-3 border-b px-4 py-3 sm:px-8">
      <AppIcon />
      <div className="min-w-0 flex-1">
        <p className="text-h2">{t('ops_brand')}</p>
        <p className="text-caption text-ink-2">{t('brand_sub')}</p>
      </div>
      <div className="bg-muted flex items-center rounded-full p-1">
        {(['en', 'hi'] as const).map((l) => (
          <button
            key={l}
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            className={`text-label cursor-pointer rounded-full px-3 py-1 ${lang === l ? 'bg-surface text-ink' : 'text-ink-2'}`}
          >
            {l === 'en' ? 'EN' : 'हि'}
          </button>
        ))}
      </div>
      <Button kind="secondary" onClick={() => void logout()}>
        {t('log_out')}
      </Button>
    </header>
  )
}

type FileItem = { upload_id: string; name: string }

function ClaimForm({
  me,
  homes,
  lastColony,
  onSent,
}: {
  me: Me
  homes: Membership[]
  lastColony: string | null
  onSent: () => void
}) {
  const { t, err, local } = useI18n()
  const { load } = useSession()
  const [colonyId, setColonyId] = useState(
    () =>
      homes.find((h) => h.neighbourhood_id === lastColony)?.neighbourhood_id ?? homes[0]!.neighbourhood_id,
  )
  const [position, setPosition] = useState<ClaimPosition | null>(null)
  const [name, setName] = useState(me.name ?? '')
  const [files, setFiles] = useState<FileItem[]>([])
  const [phones, setPhones] = useState<string[]>(() => Array<string>(PHONE_SLOTS).fill(''))
  const [busy, setBusy] = useState<'upload' | 'send' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const home = homes.find((h) => h.neighbourhood_id === colonyId)!
  const flat = [home.unit_label, local(home.block)].filter(Boolean).join(' · ') || '—'

  const addFiles = async (list: FileList | null) => {
    if (!list?.length || busy) return
    setError(null)
    const picked = Array.from(list)
    if (files.length + picked.length > MAX_FILES) return setError(t('claim_too_many_files'))
    for (const f of picked) {
      if (!FILE_TYPES.includes(f.type)) return setError(fill(t('file_type'), { x: f.name }))
      if (f.size > MAX_BYTES) return setError(fill(t('file_too_big'), { x: f.name }))
    }
    setBusy('upload')
    try {
      const added: FileItem[] = []
      for (const f of picked) {
        const link = await api<UploadLink>('POST', '/uploads', {
          purpose: 'rwa_claim_proof',
          content_type: f.type,
          size: f.size,
        })
        await putFile(link.upload_url, link.headers, f)
        added.push({ upload_id: link.upload_id, name: f.name })
      }
      setFiles((list) => [...list, ...added])
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'UPLOAD_FAILED'))
    } finally {
      setBusy(null)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const submit = async () => {
    if (busy) return
    const typed = phones.map((p) => p.trim()).filter(Boolean)
    const numbers = typed.map(mobile)
    if (!name.trim()) return setError(t('claim_need_name'))
    if (!position) return setError(t('claim_need_role'))
    if (numbers.some((n) => n === null)) return setError(t('claim_bad_phone'))
    if (files.length === 0 && new Set(numbers).size < 2) return setError(t('claim_need_proof'))
    setBusy('send')
    setError(null)
    try {
      const renamed = name.trim() !== (me.name ?? '')
      if (renamed) await api('PATCH', '/me', { name: name.trim() })
      await api<ClaimCreated>('POST', '/rwa/claims', {
        neighbourhood_id: colonyId,
        position,
        proof_upload_ids: files.map((f) => f.upload_id),
        other_member_phones: numbers,
      })
      if (renamed) void load()
      onSent()
    } catch (e) {
      if (!(e instanceof ApiError)) return setError(err('NETWORK'))
      if (e.code === 'INVALID_STATE_TRANSITION') {
        // Already an admin (another tab, or approved just now), or a claim is already open.
        void load()
        onSent()
        return setError(t('claim_already_open'))
      }
      if (e.code === 'VALIDATION_FAILED') {
        const path = e.details.issues?.[0]?.path ?? ''
        if (path.startsWith('other_member_phones')) return setError(t('claim_bad_phone'))
        if (path.startsWith('proof_upload_ids')) return setError(t('claim_need_proof'))
      }
      setError(err(e.code))
    } finally {
      setBusy(null)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="bg-surface border-line shadow-card flex w-full max-w-[680px] flex-col gap-6 rounded-3xl border p-5 sm:p-8"
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('claim_title')}</h1>
        <p className="text-body text-ink-2">{t('claim_sub')}</p>
      </header>

      {homes.length > 1 ? (
        <label className="flex flex-col gap-2">
          <span className="text-label text-ink-2">{t('claim_colony')}</span>
          <select
            value={colonyId}
            onChange={(e) => setColonyId(e.target.value)}
            className="border-line bg-surface text-body text-ink focus:border-brand h-[52px] cursor-pointer rounded-xl border px-3.5 outline-none"
          >
            {homes.map((h) => (
              <option key={h.id} value={h.neighbourhood_id}>
                {[local(h.colony), local(h.area)].filter(Boolean).join(', ')}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="bg-brand-subtle flex items-center gap-3 rounded-2xl px-4 py-3">
          <Icon src={pinIcon} />
          <div className="min-w-0">
            <p className="text-body-strong text-ink truncate">{local(home.colony)}</p>
            <p className="text-caption text-ink-2 truncate">
              {[local(home.area), local(home.city)].filter(Boolean).join(', ') || '—'}
            </p>
          </div>
        </div>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="text-label text-ink-2 pb-2">{t('claim_role')}</legend>
        <div className="flex flex-wrap gap-2">
          {POSITIONS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={position === p}
              onClick={() => setPosition(p)}
              className={`text-label h-10 cursor-pointer rounded-full border px-4 transition-colors ${position === p ? 'bg-brand border-brand text-white' : 'border-line-strong text-ink hover:bg-canvas'}`}
            >
              {t(`pos_${p}` as Key)}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-4 sm:flex-row">
        <label className="flex flex-1 flex-col gap-2">
          <span className="text-label text-ink-2">{t('claim_name')}</span>
          <input
            value={name}
            maxLength={60}
            autoComplete="name"
            onChange={(e) => setName(e.target.value)}
            className="border-line text-body focus:border-brand h-[52px] rounded-xl border px-3.5 outline-none"
          />
        </label>
        <label className="flex flex-col gap-2 sm:w-[180px]">
          <span className="text-label text-ink-2">{t('claim_flat')}</span>
          <input
            value={flat}
            readOnly
            className="border-line bg-canvas text-body text-ink-2 h-[52px] rounded-xl border px-3.5 outline-none"
          />
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('claim_proof')}</span>
        {files.length < MAX_FILES && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              void addFiles(e.dataTransfer.files)
            }}
            className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-[1.5px] border-dashed px-4 py-6 text-center transition-colors disabled:cursor-wait ${dragging ? 'border-brand bg-brand-subtle' : 'border-line-strong bg-canvas hover:bg-brand-subtle'}`}
          >
            {busy === 'upload' ? (
              <span className="text-body-strong text-ink flex items-center gap-2">
                <Spinner /> {t('claim_uploading')}
              </span>
            ) : (
              <span className="text-body-strong text-brand-ink">↑ {t('claim_upload')}</span>
            )}
            <span className="text-caption text-ink-2">{t('claim_upload_sub')}</span>
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept={FILE_TYPES.join(',')}
          onChange={(e) => void addFiles(e.target.files)}
        />
        {files.map((f) => (
          <div
            key={f.upload_id}
            className="bg-success-subtle text-success-ink flex items-center gap-3 rounded-xl px-3.5 py-2.5"
          >
            <span aria-hidden>✓</span>
            <span className="text-body min-w-0 flex-1 truncate">{f.name}</span>
            <button
              type="button"
              aria-label={fill(t('claim_remove_file'), { x: f.name })}
              onClick={() => setFiles((list) => list.filter((x) => x.upload_id !== f.upload_id))}
              className="text-label cursor-pointer px-1"
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-label text-ink-2">{t('claim_phones')}</span>
        <span className="text-caption text-ink-2">{t('claim_phones_sub')}</span>
        <div className="grid gap-3 pt-2 sm:grid-cols-3">
          {phones.map((p, i) => (
            <input
              key={i}
              value={p}
              inputMode="tel"
              maxLength={16}
              aria-label={fill(t('claim_phone_n'), { x: i + 1 })}
              placeholder={fill(t('claim_phone_n'), { x: i + 1 })}
              onChange={(e) => setPhones((list) => list.map((x, j) => (j === i ? e.target.value : x)))}
              className="border-line text-body focus:border-brand placeholder:text-ink-2 h-[48px] rounded-xl border px-3.5 outline-none"
            />
          ))}
        </div>
      </div>

      {error && <ErrorText>{error}</ErrorText>}

      <footer className="border-line flex flex-col-reverse items-stretch gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-caption text-ink-2">{t('claim_note')}</p>
        <Button type="submit" busy={busy === 'send'} disabled={busy === 'upload'}>
          {t('claim_submit')}
        </Button>
      </footer>
    </form>
  )
}

function StateCard({
  tone,
  title,
  sub,
  children,
}: {
  tone: 'accent' | 'danger'
  title: string
  sub: string
  children: ReactNode
}) {
  return (
    <div className="bg-surface border-line shadow-card flex w-full max-w-[560px] flex-col items-center gap-5 rounded-3xl border p-6 text-center sm:p-9">
      <span
        className={`flex size-20 items-center justify-center rounded-full ${tone === 'accent' ? 'bg-accent-subtle' : 'bg-danger-subtle'}`}
      >
        <img src={shieldIcon} alt="" className="size-8 opacity-70 invert" />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="text-h1">{title}</h1>
        <p className="text-body text-ink-2">{sub}</p>
      </div>
      {children}
    </div>
  )
}

function Pending({ claim }: { claim: MyClaim }) {
  const { t, local, locale } = useI18n()
  const sent = new Date(claim.created_at).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
  const steps: { title: Key; note: string; state: 'done' | 'now' | 'next' }[] = [
    { title: 'claim_step_sent', note: sent, state: 'done' },
    { title: 'claim_step_review', note: t('claim_step_review_now'), state: 'now' },
    { title: 'claim_step_access', note: t('claim_step_access_next'), state: 'next' },
  ]
  return (
    <StateCard tone="accent" title={t('claim_pending_title')} sub={t('claim_pending_sub')}>
      <p className="text-label text-ink">
        {local(claim.colony)} · {t(`pos_${claim.position}` as Key)}
      </p>
      <ol className="bg-canvas flex w-full flex-col gap-0 rounded-2xl p-4 text-left">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="flex flex-col items-center">
              <span
                className={`text-caption flex size-6 shrink-0 items-center justify-center rounded-full ${
                  s.state === 'done'
                    ? 'bg-success text-white'
                    : s.state === 'now'
                      ? 'border-accent bg-surface border-2'
                      : 'bg-muted'
                }`}
              >
                {s.state === 'done' && '✓'}
              </span>
              {i < steps.length - 1 && <span className="bg-line-strong my-1 w-0.5 flex-1" />}
            </span>
            <span className={`flex flex-col pb-4 ${s.state === 'next' ? 'text-ink-2' : 'text-ink'}`}>
              <span className="text-body-strong">{t(s.title)}</span>
              <span className={`text-caption ${s.state === 'now' ? 'text-accent-ink' : 'text-ink-2'}`}>
                {s.note}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </StateCard>
  )
}

function Rejected({ claim, onAgain }: { claim: MyClaim; onAgain: () => void }) {
  const { t, local } = useI18n()
  return (
    <StateCard tone="danger" title={t('claim_rejected_title')} sub={t('claim_rejected_sub')}>
      <p className="text-label text-ink">
        {local(claim.colony)} · {t(`pos_${claim.position}` as Key)}
      </p>
      {claim.reason && (
        <div className="bg-danger-subtle w-full rounded-2xl px-4 py-3 text-left">
          <p className="text-caption text-danger">{t('claim_reason')}</p>
          <p className="text-body text-ink pt-1">{claim.reason}</p>
        </div>
      )}
      <Button onClick={onAgain}>{t('claim_again')}</Button>
    </StateCard>
  )
}

function NoHome() {
  const { t } = useI18n()
  const { load } = useSession()
  const [busy, setBusy] = useState(false)
  return (
    <StateCard tone="accent" title={t('claim_no_home_title')} sub={t('claim_no_home_body')}>
      <Button
        kind="secondary"
        busy={busy}
        onClick={() => {
          setBusy(true)
          void load().finally(() => setBusy(false))
        }}
      >
        {t('claim_check_again')}
      </Button>
    </StateCard>
  )
}

function Retry({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="flex flex-col items-center gap-3">
      <ErrorText>{text}</ErrorText>
      <Button kind="secondary" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  )
}
