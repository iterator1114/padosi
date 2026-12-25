import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { renderSVG } from 'uqr'
import { api, ApiError, download } from '../../api/client'
import type { ColonyDetail as Colony, SetupStatus } from '../../api/types'
import { adminRoleLabel, fill, initials, shortDate, useI18n, type Key } from '../../i18n'
import { navigate } from '../../router'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../../ui'
import { Field } from '../AppConfig'
import { areaKm2, BoundaryMap, centroid, selfCrossing, toPolygon, type Point } from './BoundaryMap'
import { input } from './NewColony'
import { OPS_COLONIES } from './paths'

/** A colony can go live when this share of its flats has a verified resident. */
const LIVE_AT = 0.6

export const STATUS: Record<SetupStatus, { label: Key; tone: 'muted' | 'success' | 'brand' | 'danger' }> = {
  setup: { label: 'cn_st_setup', tone: 'muted' },
  pilot: { label: 'cn_st_pilot', tone: 'success' },
  live: { label: 'cn_st_live', tone: 'brand' },
  paused: { label: 'cn_st_paused', tone: 'danger' },
}

/**
 * /ops/colonies/{id}: Figma CON-04 Colony detail. Numbers, RWA admins and the claim link, the invite
 * link with QR, poster and WhatsApp, and the Draft → Pilot → Live steps.
 */
export function ColonyDetail({ id, onForbidden }: { id: string; onForbidden: () => void }) {
  const { t, err, local } = useI18n()
  const [c, setC] = useState<Colony | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      setError(code === 'NOT_FOUND' ? t('cn_not_found') : err(code))
    },
    [onForbidden, err, t],
  )

  useEffect(() => {
    let live = true
    setC(null)
    setError(null)
    api<Colony>('GET', `/admin/neighbourhoods/${id}`)
      .then((r) => live && setC(r))
      .catch((e) => live && fail(e))
    return () => {
      live = false
    }
  }, [id, fail])

  async function patch(body: object, what: string) {
    setBusy(what)
    setError(null)
    try {
      setC(await api<Colony>('PATCH', `/admin/neighbourhoods/${id}`, body))
      return true
    } catch (e) {
      fail(e)
      return false
    } finally {
      setBusy(null)
    }
  }

  if (!c)
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        {error ? <ErrorText>{error}</ErrorText> : <Spinner />}
      </div>
    )

  const place = local(c.area) || local(c.city)
  const share = c.units ? c.verified_homes / c.units : 0
  const pct = Math.round(share * 100)
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1">
            {local(c.name)}
            {place && ` · ${place}`}
          </h1>
          <BackLink />
        </div>
        <div className="flex items-center gap-3">
          <Chip tone={STATUS[c.status].tone}>{t(STATUS[c.status].label)}</Chip>
          <Button kind="secondary" onClick={() => setEditing(true)}>
            {t('cn_edit')}
          </Button>
        </div>
      </header>

      {error && <ErrorText>{error}</ErrorText>}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat label={t('cn_flats')} value={c.units} />
        <Stat
          label={t('cn_verified_homes')}
          value={c.verified_homes}
          chip={c.units > 0 && <Chip tone="success">{pct}%</Chip>}
        />
        <Stat
          label={t('cn_pending')}
          value={c.pending}
          chip={
            c.pending_over_sla > 0 && (
              <Chip tone="danger">{fill(t('cn_over_sla'), { x: c.pending_over_sla })}</Chip>
            )
          }
        />
        <Stat label={t('cn_admins')} value={c.admins} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
        <div className="flex flex-col gap-5">
          <Invite c={c} onForbidden={onForbidden} />
          <Boundary
            c={c}
            busy={busy === 'boundary'}
            onSave={(points) => patch({ polygon: toPolygon(points), location: centroid(points) }, 'boundary')}
          />
        </div>
        <div className="flex flex-col gap-5">
          <Admins c={c} />
          <Timeline
            c={c}
            pct={pct}
            busy={busy}
            onPilot={() => void patch({ status: 'pilot' }, 'pilot')}
            onLive={() => void patch({ status: 'live' }, 'live')}
          />
        </div>
      </div>

      {editing && (
        <EditColony
          c={c}
          busy={busy === 'edit'}
          onClose={() => setEditing(false)}
          onSave={async (body) => {
            if (await patch(body, 'edit')) setEditing(false)
          }}
        />
      )}
    </div>
  )
}

/** The saved outer ring of the boundary, as map corners (the closing corner left out). */
function savedPoints(c: Colony): Point[] {
  const ring = c.polygon?.coordinates[0]?.[0] ?? []
  return ring.slice(0, -1).map(([lng, lat]) => ({ lat: lat!, lng: lng! }))
}

/**
 * The colony's boundary on the map (not a Figma frame: CON-04 has no map). "Edit boundary" opens the
 * same drawing tools as New colony; Save sends the new shape and its middle as the pin.
 */
function Boundary({
  c,
  busy,
  onSave,
}: {
  c: Colony
  busy: boolean
  onSave: (points: Point[]) => Promise<boolean>
}) {
  const { t, lang } = useI18n()
  const saved = useMemo(() => savedPoints(c), [c])
  const [editing, setEditing] = useState(false)
  const [points, setPoints] = useState<Point[]>(saved)
  const [past, setPast] = useState<Point[][]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const change = (next: Point[]) => {
    setPast((h) => [...h.slice(-30), points])
    setPoints(next)
    setProblem(null)
  }
  const shown = editing ? points : saved
  const pin = useMemo(() => (shown.length >= 3 ? centroid(shown) : c.location), [shown, c.location])
  const crossed = editing && selfCrossing(points) !== null

  function start() {
    setPoints(saved)
    setPast([])
    setProblem(null)
    setEditing(true)
  }

  async function save() {
    if (points.length < 3) return setProblem(t('cn_need_boundary'))
    if (selfCrossing(points)) return setProblem(t('cn_bad_shape'))
    if (await onSave(points)) setEditing(false)
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-h2">{t('cn_boundary')}</h2>
        {editing ? (
          <div className="flex flex-wrap gap-2">
            <Button
              kind="secondary"
              disabled={past.length === 0}
              onClick={() => {
                setPoints(past[past.length - 1]!)
                setPast((h) => h.slice(0, -1))
              }}
            >
              {t('cn_undo_point')}
            </Button>
            <Button kind="secondary" disabled={points.length === 0} onClick={() => change([])}>
              {t('cn_clear')}
            </Button>
            <Button kind="secondary" onClick={() => setEditing(false)} disabled={busy}>
              {t('cn_cancel')}
            </Button>
            <Button onClick={() => void save()} busy={busy}>
              {t('cn_save')}
            </Button>
          </div>
        ) : (
          <Button kind="secondary" onClick={start}>
            {saved.length ? t('cn_edit_boundary') : t('cn_draw_boundary')}
          </Button>
        )}
      </div>
      {!editing && saved.length === 0 && <p className="text-caption text-ink-2">{t('cn_no_boundary')}</p>}
      <BoundaryMap
        key={editing ? 'edit' : 'view'}
        points={shown}
        pin={pin}
        center={c.location}
        label={t('cn_boundary')}
        readOnly={!editing}
        onAdd={(p) => change([...points, p])}
        onDraw={change}
        onChange={change}
      />
      {crossed && <p className="text-caption text-danger">{t('cn_bad_shape')}</p>}
      {problem && !crossed && <ErrorText>{problem}</ErrorText>}
      {shown.length >= 3 && (
        <p className="text-caption text-ink-2">
          {fill(t('cn_area_short'), {
            a: areaKm2(shown).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { maximumFractionDigits: 2 }),
            n: shown.length,
          })}
        </p>
      )}
    </Card>
  )
}

function BackLink() {
  const { t } = useI18n()
  return (
    <a
      href={OPS_COLONIES}
      onClick={(e) => {
        e.preventDefault()
        navigate(OPS_COLONIES)
      }}
      className="text-caption text-ink-2 hover:text-brand-ink self-start"
    >
      ← {t('cn_all')}
    </a>
  )
}

function Stat({ label, value, chip }: { label: string; value: number; chip?: ReactNode }) {
  return (
    <Card className="flex flex-col gap-2">
      <span className="text-caption text-ink-2">{label}</span>
      <span className="flex items-center gap-2">
        <span className="text-h1">{value.toLocaleString('en-IN')}</span>
        {chip}
      </span>
    </Card>
  )
}

/** WhatsApp text in the colony's main language. */
function waText(c: Colony, url: string) {
  const name = c.languages[0] === 'hi' ? (c.name.hi ?? c.name.en) : c.name.en
  return c.languages[0] === 'hi'
    ? `नमस्ते! ${name} अब Padosi पर है: नोटिस, शिकायतें और ज़रूरी नंबर एक जगह। इस लिंक से जुड़ें: ${url}`
    : `Hi! ${name} is now on Padosi: notices, complaints and useful numbers in one place. Join with this link: ${url}`
}
const openWhatsApp = (text: string) =>
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')

function Invite({ c, onForbidden }: { c: Colony; onForbidden: () => void }) {
  const { t, err } = useI18n()
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const qr = useMemo(() => renderSVG(c.invite_url, { border: 1 }), [c.invite_url])

  async function poster() {
    setBusy(true)
    setError(null)
    try {
      await download(c.poster_pdf_url.replace(/^\/v1/, ''), 'padosi-poster.pdf')
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      setError(err(code))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-h2">{t('cn_invite')}</h2>
      <div className="flex flex-col gap-5 sm:flex-row">
        <div
          role="img"
          aria-label={t('cn_qr')}
          className="border-line size-[148px] shrink-0 self-start rounded-xl border p-2 [&>svg]:size-full"
          dangerouslySetInnerHTML={{ __html: qr }}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <span className="text-caption text-ink-2">{t('cn_join_link')}</span>
          <div className="bg-canvas flex items-center gap-3 rounded-xl px-4 py-3">
            <span className="text-body min-w-0 flex-1 truncate">
              {c.invite_url.replace(/^https?:\/\//, '')}
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(c.invite_url).then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 2000)
                })
              }}
              className="text-label text-brand-ink cursor-pointer hover:underline"
            >
              {copied ? t('cn_copied') : t('cn_copy')}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void poster()} busy={busy}>
              {t('cn_poster')}
            </Button>
            <Button kind="secondary" onClick={() => openWhatsApp(waText(c, c.invite_url))}>
              {t('cn_whatsapp')}
            </Button>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <p className="text-caption text-ink-2">{fill(t('cn_poster_note'), { x: c.joins_from_link })}</p>
          {c.status === 'setup' && <p className="text-caption text-accent-ink">{t('cn_link_after_pilot')}</p>}
          {c.status === 'paused' && <p className="text-caption text-danger">{t('cn_link_paused')}</p>}
        </div>
      </div>
    </Card>
  )
}

function Admins({ c }: { c: Colony }) {
  const { t, lang } = useI18n()
  const message =
    lang === 'hi'
      ? `${c.name.hi ?? c.name.en} की RWA के लिए: अपने फ़ोन नंबर से लॉगिन करें और एडमिन एक्सेस का दावा करें: ${c.claim_url}`
      : `For the RWA of ${c.name.en}: log in with your phone number and claim admin access: ${c.claim_url}`
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-h2">{t('cn_admins')}</h2>
        <button
          type="button"
          onClick={() => openWhatsApp(message)}
          className="text-label text-brand-ink cursor-pointer hover:underline"
        >
          {t('cn_send_claim')}
        </button>
      </div>
      {c.rwa_admins.length === 0 ? (
        <p className="text-caption text-ink-2">{t('cn_no_admins')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {c.rwa_admins.map((a) => (
            <li key={a.user_id} className="flex items-center gap-3">
              <Avatar text={initials(a.name)} size={32} />
              <span className="text-body min-w-0 flex-1 truncate">{a.name ?? t('usr_no_name')}</span>
              {a.roles.slice(0, 1).map((r) => (
                <Chip key={r} tone="brand">
                  {adminRoleLabel(r, lang)}
                </Chip>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Timeline({
  c,
  pct,
  busy,
  onPilot,
  onLive,
}: {
  c: Colony
  pct: number
  busy: string | null
  onPilot: () => void
  onLive: () => void
}) {
  const { t, locale } = useI18n()
  const launched = c.launched_at !== null
  const steps: { title: string; line: string; state: 'done' | 'now' | 'next'; action?: ReactNode }[] = [
    {
      title: t('cn_step_draft'),
      line: [shortDate(c.created_at, locale), c.created_by?.name].filter(Boolean).join(' · '),
      state: 'done',
    },
    {
      title: t('cn_step_pilot'),
      line: launched
        ? fill(t('cn_step_pilot_since'), { x: shortDate(c.launched_at, locale) })
        : t('cn_step_pilot_next'),
      state: c.status === 'live' ? 'done' : c.status === 'pilot' ? 'now' : launched ? 'done' : 'next',
      action: c.status === 'setup' && (
        <Button onClick={onPilot} busy={busy === 'pilot'} className="mt-1 self-start">
          {t('cn_mark_pilot')}
        </Button>
      ),
    },
    {
      title: t('cn_step_live'),
      line:
        c.status === 'live'
          ? fill(t('cn_step_live_now'), { x: pct })
          : fill(t('cn_step_live_next'), { x: Math.round(LIVE_AT * 100), y: pct }),
      state: c.status === 'live' ? 'done' : 'next',
      action: c.status === 'pilot' && pct >= LIVE_AT * 100 && (
        <Button onClick={onLive} busy={busy === 'live'} className="mt-1 self-start">
          {t('cn_mark_live')}
        </Button>
      ),
    },
  ]
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-h2">{t('cn_status')}</h2>
      {c.status === 'paused' && <p className="text-caption text-danger">{t('cn_paused_note')}</p>}
      <ol className="flex flex-col gap-4" aria-label={t('cn_status')}>
        {steps.map((s) => (
          <li key={s.title} className="flex gap-3">
            {/* Figma: green filled circle with a white tick (done), marigold ring (now), grey dot (next). */}
            <span
              aria-hidden
              className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center self-start rounded-full text-[12px] leading-none font-bold text-white ${
                s.state === 'done'
                  ? 'bg-success'
                  : s.state === 'now'
                    ? 'border-accent bg-accent-subtle border-2'
                    : 'bg-muted'
              }`}
            >
              {s.state === 'done' && '✓'}
            </span>
            <div className="flex flex-col gap-0.5">
              <span className="text-body-strong">{s.title}</span>
              <span className={`text-caption ${s.state === 'now' ? 'text-accent-ink' : 'text-ink-2'}`}>
                {s.line}
              </span>
              {s.action}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** Edit: English and Hindi name, PIN code, status and main language. Sends only what changed. */
function EditColony({
  c,
  busy,
  onClose,
  onSave,
}: {
  c: Colony
  busy: boolean
  onClose: () => void
  onSave: (body: object) => Promise<void>
}) {
  const { t } = useI18n()
  const [en, setEn] = useState(c.name.en)
  const [hi, setHi] = useState(c.name.hi ?? '')
  const [pin, setPin] = useState(c.pincode ?? '')
  const [status, setStatus] = useState<SetupStatus>(c.status)
  const [main, setMain] = useState<'hi' | 'en'>(c.languages[0] ?? 'hi')
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [onClose])

  function save() {
    if (en.trim().length < 2) return setProblem(t('cn_need_name'))
    if (pin && !/^[1-9][0-9]{5}$/.test(pin)) return setProblem(t('cn_bad_pin'))
    const body: Record<string, unknown> = {}
    if (en.trim() !== c.name.en || hi.trim() !== (c.name.hi ?? ''))
      body.name = { en: en.trim(), ...(hi.trim() ? { hi: hi.trim() } : {}) }
    if (pin !== (c.pincode ?? '')) body.pincode = pin || null
    if (status !== c.status) body.status = status
    if (main !== c.languages[0]) body.languages = [main, main === 'hi' ? 'en' : 'hi']
    if (Object.keys(body).length === 0) return onClose()
    void onSave(body)
  }

  return (
    <div className="bg-scrim fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-colony"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface shadow-card flex max-h-full w-full max-w-[480px] flex-col gap-4 overflow-y-auto rounded-[18px] p-6"
      >
        <h2 id="edit-colony" className="text-h2">
          {t('cn_edit_title')}
        </h2>
        <Field label={t('cn_name_en')}>
          <input value={en} maxLength={80} onChange={(e) => setEn(e.target.value)} className={input} />
        </Field>
        <Field label={t('cn_name_hi')} help={t('cn_name_hi_help')}>
          <input
            value={hi}
            maxLength={80}
            lang="hi"
            onChange={(e) => setHi(e.target.value)}
            className={input}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('cn_pin')}>
            <input
              value={pin}
              inputMode="numeric"
              maxLength={6}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              className={input}
            />
          </Field>
          <Field label={t('cn_status_short')}>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as SetupStatus)}
              className={`${input} cursor-pointer`}
            >
              {(Object.keys(STATUS) as SetupStatus[]).map((s) => (
                <option key={s} value={s}>
                  {t(STATUS[s].label)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-label text-ink-2">{t('cn_main_lang')}</span>
          <div className="flex gap-2">
            {(['hi', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={main === l}
                onClick={() => setMain(l)}
                className={`text-label cursor-pointer rounded-full px-4 py-2 ${main === l ? 'bg-brand text-white' : 'border-line bg-surface text-ink hover:bg-canvas border'}`}
              >
                {l === 'hi' ? 'हिंदी' : 'English'}
              </button>
            ))}
          </div>
        </div>
        {status === 'paused' && c.status !== 'paused' && (
          <p className="text-caption text-danger">{t('cn_pause_warn')}</p>
        )}
        {problem && <ErrorText>{problem}</ErrorText>}
        <div className="flex justify-end gap-3">
          <Button kind="secondary" onClick={onClose}>
            {t('cn_cancel')}
          </Button>
          <Button onClick={save} busy={busy}>
            {t('cn_save')}
          </Button>
        </div>
      </div>
    </div>
  )
}
