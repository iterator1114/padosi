import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, putFile } from '../api/client'
import type { ComplaintDetail, ComplaintEvent, ComplaintList, UploadLink } from '../api/types'
import checkGreen from '../assets/icons/check-circle-green.svg'
import { fill, useI18n, type Key } from '../i18n'
import { navigate } from '../router'
import { useColony } from '../session'
import { Button, Card, Chip, ErrorText, Icon, Spinner } from '../ui'
import { CAT_LABEL, clock, DAY, indiaDate, timeLimit } from './Complaints'

type Status = 'open' | 'in_progress' | 'resolved'
const STATUSES: { status: Status; label: Key }[] = [
  { status: 'open', label: 'cp_open' },
  { status: 'in_progress', label: 'cp_in_progress' },
  { status: 'resolved', label: 'cp_resolved' },
]
const NEW = '__new'
const keyOf = (a: { name: string; role: string | null } | null) => (a ? `${a.name}\u0000${a.role ?? ''}` : '')
const label = (a: { name: string; role: string | null }) => [a.name, a.role].filter(Boolean).join(' · ')

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand bg-surface w-full rounded-xl border px-3.5 py-2.5 outline-none'

/**
 * RWA-13 Complaint detail: what the resident said, the timeline ("Progress & escalation") and the
 * "Update complaint" form (assignee, status, proof of work, note for residents).
 */
export function ComplaintDetailPage({ id }: { id: string }) {
  const { t, err, lang } = useI18n()
  const { reload } = useColony()
  const [c, setC] = useState<ComplaintDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setC(await api<ComplaintDetail>('GET', `/tickets/${id}`))
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  // Photo links work for 5 minutes: fetch again a little before they stop.
  useEffect(() => {
    if (!c?.links_expire_at) return
    const wait = new Date(c.links_expire_at).getTime() - Date.now() - 15_000
    const timer = setTimeout(() => void load(), Math.max(wait, 30_000))
    return () => clearTimeout(timer)
  }, [c?.links_expire_at, load])

  if (error) return <ErrorText>{err(error)}</ErrorText>
  if (!c) return <Spinner />

  const limit = timeLimit(c, t)
  const raisedBy = [c.raised_by?.name, c.raised_by?.flat ?? c.location_text, when(c.created_at, lang, t)]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">
          #{c.number} · {c.title}
        </h1>
        <a
          href="/complaints"
          onClick={(e) => {
            e.preventDefault()
            navigate('/complaints')
          }}
          className="text-label text-ink-2 hover:text-ink w-fit"
        >
          {t('cd_back')}
        </a>
        <div className="mt-2 flex flex-wrap gap-2">
          <Chip tone="brand">{t(CAT_LABEL[c.category])}</Chip>
          <Chip tone={limit.tone}>
            {c.escalated && limit.tone === 'danger' ? `${limit.text} · ${t('cd_escalated')}` : limit.text}
          </Chip>
          <Chip tone="muted">▲ {fill(t('cd_affected'), { n: c.affected_count })}</Chip>
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card className="flex flex-col gap-3">
            <h2 className="text-h2">{t('cd_said')}</h2>
            <p className="text-body whitespace-pre-line">{c.description}</p>
            {c.photos.length > 0 && <Photos files={c.photos} />}
            <p className="text-caption text-ink-2">{fill(t('cd_raised_by'), { x: raisedBy })}</p>
          </Card>

          <Card className="flex flex-col gap-4">
            <h2 className="text-h2">{t('cd_progress')}</h2>
            <Timeline c={c} />
          </Card>
        </div>

        <UpdateCard
          c={c}
          onSaved={(next) => {
            setC(next)
            reload()
          }}
        />
      </div>
    </div>
  )
}

/** "today 8:10 am", "Yesterday 9:00 am", "24 Dec 9:00 am" (India time). */
function when(iso: string, lang: 'en' | 'hi', t: (k: Key) => string, capital = false) {
  const day = indiaDate(new Date(iso).getTime())
  const today = indiaDate(Date.now())
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY)
  const time = clock(iso, lang)
  if (days === 0) {
    const word = t('cd_today')
    return `${capital && lang === 'en' ? word[0]!.toUpperCase() + word.slice(1) : word} ${time}`
  }
  if (days === 1) return `${t('yesterday')} ${time}`
  const date = new Date(iso).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  })
  return `${date} ${time}`
}

function Photos({ files }: { files: ComplaintDetail['photos'] }) {
  const { t } = useI18n()
  return (
    <div className="flex flex-wrap gap-3">
      {files.map((f, i) =>
        f.url ? (
          <a key={i} href={f.url} target="_blank" rel="noreferrer">
            <img
              src={f.url}
              alt={fill(t('cd_photo'), { n: i + 1 })}
              className="bg-muted h-[90px] w-[130px] rounded-xl object-cover"
            />
          </a>
        ) : (
          <span key={i} className="bg-muted block h-[90px] w-[130px] rounded-xl" />
        ),
      )}
    </div>
  )
}

type Row = {
  key: string
  mark: 'done' | 'alert' | 'waiting'
  title: string
  sub: string | null
  note?: string
  photos?: ComplaintEvent['photos']
}

/** One line per step, oldest first, and a last "Waiting for…" line while it is not finished. */
function Timeline({ c }: { c: ComplaintDetail }) {
  const { t, lang } = useI18n()
  const assigneeText = (s: string) => {
    const [name, role] = s.split(' · ')
    return role ? `${name} (${role.toLowerCase()})` : name!
  }
  const rows: Row[] = c.timeline.map((e, i) => {
    const time = i === 0 ? when(e.at, lang, t, true) : clock(e.at, lang)
    const sub = [time, e.actor?.name].filter(Boolean).join(' · ')
    switch (e.kind) {
      case 'raised':
        return { key: e.id, mark: 'done', title: t('cd_ev_raised'), sub: time }
      case 'seen':
        return { key: e.id, mark: 'done', title: t('cd_ev_seen'), sub }
      case 'escalated': {
        const president =
          !e.actor || e.actor.roles.includes('president') || !e.actor.roles.includes('secretary')
        const hours = Math.round((new Date(e.at).getTime() - new Date(c.created_at).getTime()) / 3_600_000)
        return {
          key: e.id,
          mark: 'alert',
          title: t(president ? 'cd_ev_escalated_president' : 'cd_ev_escalated_secretary'),
          sub: [
            fill(t('cd_hours_passed'), { n: hours }),
            e.actor?.name ? fill(t('cd_notified'), { x: e.actor.name }) : null,
          ]
            .filter(Boolean)
            .join(' · '),
        }
      }
      case 'resolved':
        return {
          key: e.id,
          mark: 'done',
          title: t('cd_ev_resolved'),
          sub,
          note: e.note ?? undefined,
          photos: e.photos,
        }
      case 'reopened':
        return { key: e.id, mark: 'alert', title: t('cd_ev_reopened'), sub, note: e.note ?? undefined }
      case 'confirmed':
        return { key: e.id, mark: 'done', title: t('cd_ev_confirmed'), sub }
      case 'auto_closed':
        return { key: e.id, mark: 'done', title: t('cd_ev_auto_closed'), sub: time }
      default: {
        let title: string
        if (e.assignee) {
          title = fill(t('cd_ev_assigned'), { x: assigneeText(e.assignee) })
        } else if (e.status === 'in_progress') title = t('cd_ev_in_progress')
        else if (e.status === 'open') title = t('cd_ev_open')
        else if (e.photos.length && !e.note) title = t('cd_ev_photos')
        else title = t('cd_ev_update')
        return { key: e.id, mark: 'done', title, sub, note: e.note ?? undefined, photos: e.photos }
      }
    }
  })
  if (c.status === 'open' || c.status === 'in_progress') {
    const latest = [...c.timeline].reverse().find((e) => e.note && e.kind !== 'escalated')
    rows.push({
      key: 'waiting',
      mark: 'waiting',
      title: t('cd_waiting_fix'),
      sub: null,
      note: latest?.note ?? undefined,
    })
  } else if (c.status === 'resolved') {
    rows.push({
      key: 'waiting',
      mark: 'waiting',
      title: fill(t('cd_waiting_confirm'), { x: c.raised_by?.name ?? t('cd_resident') }),
      sub: null,
    })
  }

  return (
    <ol className="flex flex-col gap-4">
      {rows.map((r) => (
        <li key={r.key} className="flex gap-3">
          <Mark kind={r.mark} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className={`text-body-strong ${r.mark === 'alert' ? 'text-danger' : ''}`}>{r.title}</p>
            {r.sub && <p className="text-caption text-ink-2">{r.sub}</p>}
            {r.note && (
              <p className={`text-caption ${r.mark === 'waiting' ? 'text-accent-ink' : 'text-ink-2'}`}>
                {r.note}
              </p>
            )}
            {r.photos && r.photos.length > 0 && (
              <div className="mt-1">
                <Photos files={r.photos} />
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

function Mark({ kind }: { kind: Row['mark'] }) {
  if (kind === 'done')
    return (
      <span className="bg-success mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] text-white">
        ✓
      </span>
    )
  if (kind === 'alert')
    return (
      <span className="bg-danger mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white">
        !
      </span>
    )
  return (
    <span className="border-accent bg-accent-subtle mt-0.5 inline-block size-5 shrink-0 rounded-full border-2" />
  )
}

type Proof = { upload_id: string; name: string }

/** The right-hand "Update complaint" card. Only what changed is sent; one save is one timeline step. */
function UpdateCard({ c, onSaved }: { c: ComplaintDetail; onSaved: (next: ComplaintDetail) => void }) {
  const { t, err } = useI18n()
  const { colonyId } = useColony()
  const [people, setPeople] = useState<{ name: string; role: string | null }[]>([])
  const [who, setWho] = useState(keyOf(c.assignee))
  const [newName, setNewName] = useState('')
  const [newRole, setNewRole] = useState('')
  const [status, setStatus] = useState<Status>(c.status === 'closed' ? 'resolved' : c.status)
  const [proofs, setProofs] = useState<Proof[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'save' | 'resolve' | 'upload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<ComplaintList>('GET', `/neighbourhoods/${colonyId}/tickets?status=open`)
      .then((r) => setPeople(r.assignees))
      .catch(() => setPeople([]))
  }, [colonyId])

  if (!c.can_update)
    return (
      <Card className="flex flex-col gap-2">
        <h2 className="text-h2">{t('cd_update')}</h2>
        <p className="text-body text-ink-2">
          {t(c.status === 'resolved' ? 'cd_done_resolved' : 'cd_done_closed')}
        </p>
      </Card>
    )

  const options = [...people]
  if (c.assignee && !options.some((p) => keyOf(p) === keyOf(c.assignee))) options.unshift(c.assignee)

  function assigneeChange(): { name: string; role?: string } | null | undefined {
    if (who === NEW) {
      const name = newName.trim()
      if (!name) return undefined
      return newRole.trim() ? { name, role: newRole.trim() } : { name }
    }
    if (who === keyOf(c.assignee)) return undefined
    if (!who) return null
    const p = options.find((o) => keyOf(o) === who)!
    return p.role ? { name: p.name, role: p.role } : { name: p.name }
  }

  const change = assigneeChange()
  const dirty = change !== undefined || status !== c.status || note.trim().length > 0 || proofs.length > 0

  async function send(resolve: boolean) {
    const body: Record<string, unknown> = {}
    if (change !== undefined) body.assignee = change
    const next = resolve ? 'resolved' : status
    if (next !== c.status) body.status = next
    if (note.trim()) body.note = note.trim()
    if (proofs.length) body.proof_upload_ids = proofs.map((p) => p.upload_id)
    setBusy(resolve ? 'resolve' : 'save')
    setError(null)
    setSaved(false)
    try {
      const out = await api<ComplaintDetail>('PATCH', `/tickets/${c.id}`, body)
      setProofs([])
      setNote('')
      setNewName('')
      setNewRole('')
      setWho(keyOf(out.assignee))
      setStatus(out.status === 'closed' ? 'resolved' : out.status)
      setSaved(true)
      onSaved(out)
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    } finally {
      setBusy(null)
    }
  }

  async function upload(files: FileList | null) {
    const picked = [...(files ?? [])]
    if (!picked.length) return
    setBusy('upload')
    setError(null)
    try {
      const added: Proof[] = []
      for (const f of picked) {
        if (!['image/jpeg', 'image/png'].includes(f.type) || f.size > 5 * 1024 * 1024) {
          setError(t('cd_photo_types'))
          continue
        }
        const link = await api<UploadLink>('POST', '/uploads', {
          purpose: 'complaint_photo',
          content_type: f.type,
          size: f.size,
        })
        await putFile(link.upload_url, link.headers, f)
        added.push({ upload_id: link.upload_id, name: f.name.slice(0, 80) })
      }
      setProofs((p) => [...p, ...added])
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'UPLOAD_FAILED'))
    } finally {
      setBusy(null)
      if (file.current) file.current.value = ''
    }
  }

  return (
    <Card className="flex flex-col gap-4 lg:sticky lg:top-0">
      <h2 className="text-h2">{t('cd_update')}</h2>

      <label className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('cd_assigned_to')}</span>
        <select value={who} onChange={(e) => setWho(e.target.value)} className={`${input} cursor-pointer`}>
          <option value="">{t('cd_nobody')}</option>
          {options.map((p) => (
            <option key={keyOf(p)} value={keyOf(p)}>
              {label(p)}
            </option>
          ))}
          <option value={NEW}>{t('cd_someone_else')}</option>
        </select>
      </label>
      {who === NEW && (
        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={60}
            placeholder={t('cd_name')}
            aria-label={t('cd_name')}
            className={input}
          />
          <input
            value={newRole}
            onChange={(e) => setNewRole(e.target.value)}
            maxLength={40}
            placeholder={t('cd_role')}
            aria-label={t('cd_role')}
            className={input}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('cd_status')}</span>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <button
              key={s.status}
              type="button"
              onClick={() => setStatus(s.status)}
              aria-pressed={status === s.status}
              className={`text-label h-9 cursor-pointer rounded-full px-4 transition-colors ${status === s.status ? 'bg-brand text-white' : 'bg-surface border-line text-ink hover:bg-canvas border'}`}
            >
              {t(s.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('cd_proof')}</span>
        {proofs.map((p) => (
          <p
            key={p.upload_id}
            className="text-label bg-success-subtle text-ink flex items-center gap-2 rounded-xl px-3 py-2.5"
          >
            <Icon src={checkGreen} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <button
              type="button"
              onClick={() => setProofs((all) => all.filter((x) => x.upload_id !== p.upload_id))}
              aria-label="✕"
              className="text-ink-2 hover:text-ink cursor-pointer px-1"
            >
              ✕
            </button>
          </p>
        ))}
        <input
          ref={file}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          hidden
          onChange={(e) => void upload(e.target.files)}
        />
        <button
          type="button"
          disabled={busy !== null || proofs.length >= 4}
          onClick={() => file.current?.click()}
          className="text-label text-brand-ink w-fit cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === 'upload' ? <Spinner /> : t('cd_add_photo')}
        </button>
      </div>

      <label className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('cd_note')}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          rows={2}
          placeholder={t('cd_note_ph')}
          className={`${input} resize-y`}
        />
      </label>

      {error && <ErrorText>{error}</ErrorText>}
      {saved && (
        <p role="status" className="text-caption bg-success-subtle text-success-ink rounded-[10px] px-3 py-2">
          ✓ {t('cd_saved')}
        </p>
      )}

      <Button full busy={busy === 'save'} disabled={busy !== null || !dirty} onClick={() => void send(false)}>
        {t('cd_save')}
      </Button>
      <Button
        full
        kind="outline-brand"
        busy={busy === 'resolve'}
        disabled={busy !== null}
        onClick={() => void send(true)}
      >
        {t('cd_mark_resolved')}
      </Button>
      <p className="text-caption text-ink-2">
        {fill(t('cd_resolve_hint'), { x: c.raised_by?.name ?? t('cd_resident') })}
      </p>
    </Card>
  )
}
