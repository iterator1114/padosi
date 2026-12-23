import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { DocumentDecideResult, DocumentView, OpsQueue, OpsQueueItem } from '../api/types'
import checkGreen from '../assets/icons/check-circle-green.svg'
import checkGrey from '../assets/icons/check-circle-grey.svg'
import checkRed from '../assets/icons/check-circle-red.svg'
import billsIcon from '../assets/icons/bills.svg'
import { DecideMessage } from '../decide'
import { fill, initials, useI18n, type Key } from '../i18n'
import { docLabel } from '../proof'
import { Avatar, Button, Card, Chip, ErrorText, Icon, Spinner } from '../ui'

const QUEUE = '/admin/verification-documents'
const HOUR = 3_600_000

const REASONS: Key[] = [
  'ops_reason_name',
  'ops_reason_address',
  'ops_reason_old',
  'ops_reason_unclear',
  'ops_reason_not_living',
]

const claimsKey = {
  owner: 'ops_claims_owner',
  tenant: 'ops_claims_tenant',
  family: 'ops_claims_family',
} as const

type Decision = 'approve' | 'reject' | 'reject_resident'

/** Whole hours since `iso` (0 when less than an hour). */
const hoursSince = (iso: string, now: number) =>
  Math.max(0, Math.floor((now - new Date(iso).getTime()) / HOUR))

/** Red once the 24-hour target is missed, amber in the second half, green before that. */
function ageTone(item: OpsQueueItem, now: number) {
  const left = new Date(item.due_at).getTime() - now
  if (left <= 0) return 'danger' as const
  return left <= 12 * HOUR ? ('accent' as const) : ('success' as const)
}

const lastName = (name: string | null) => name?.trim().split(/\s+/).slice(1).pop()?.toLowerCase() ?? null

/**
 * Padosi team review of resident documents, for colonies whose RWA is not on Padosi (Figma CON-05).
 * Left: the queue, oldest first. Right: the open document, checks and the three decisions.
 */
export function VerificationQueue({
  onCount,
  onForbidden,
}: {
  onCount: (n: number) => void
  onForbidden: () => void
}) {
  const { t, err, local } = useI18n()
  const [items, setItems] = useState<OpsQueueItem[]>([])
  const [total, setTotal] = useState(0)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return code
    },
    [onForbidden],
  )

  const load = useCallback(async () => {
    try {
      const q = await api<OpsQueue>('GET', QUEUE)
      setItems(q.items)
      setTotal(q.total)
      setCursor(q.next_cursor)
      setError(null)
      setSelectedId((id) => (id && q.items.some((i) => i.id === id) ? id : (q.items[0]?.id ?? null)))
    } catch (e) {
      setError(fail(e))
    } finally {
      setLoading(false)
    }
  }, [fail])

  useEffect(() => {
    void load()
    // New documents keep arriving; the hour chips move on too.
    const refresh = setInterval(() => void load(), 120_000)
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      clearInterval(refresh)
      clearInterval(clock)
    }
  }, [load])

  useEffect(() => onCount(total), [total, onCount])

  async function loadMore() {
    if (!cursor) return
    setLoadingMore(true)
    try {
      const q = await api<OpsQueue>('GET', `${QUEUE}?cursor=${cursor}`)
      setItems((list) => [...list, ...q.items.filter((i) => !list.some((x) => x.id === i.id))])
      setTotal(q.total)
      setCursor(q.next_cursor)
    } catch (e) {
      setMessage({ ok: false, text: err(fail(e)) })
    } finally {
      setLoadingMore(false)
    }
  }

  /** Takes a decided (or already gone) document out of the list and opens the next one. */
  function drop(id: string) {
    const at = items.findIndex((i) => i.id === id)
    const rest = items.filter((i) => i.id !== id)
    setItems(rest)
    setSelectedId(rest[Math.min(Math.max(at, 0), rest.length - 1)]?.id ?? null)
    setTotal((n) => Math.max(0, n - 1))
  }

  function next() {
    if (!items.length) return
    const at = items.findIndex((i) => i.id === selectedId)
    setSelectedId(items[(at + 1) % items.length]!.id)
  }

  const selected = items.find((i) => i.id === selectedId) ?? null

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('ops_title')}</h1>
        <p className="text-body text-ink-2">{t('ops_sub')}</p>
      </header>

      <DecideMessage message={message} />

      {loading ? (
        <Spinner />
      ) : error ? (
        <div className="flex flex-col items-start gap-3">
          <ErrorText>{err(error)}</ErrorText>
          <Button kind="secondary" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <Card className="flex max-w-[560px] flex-col gap-2 p-6">
          <h2 className="text-h2">{t('ops_empty_title')}</h2>
          <p className="text-body text-ink-2">{t('ops_empty_body')}</p>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,360px)_1fr]">
          <div className="flex flex-col gap-3">
            <ul className="bg-surface border-line overflow-hidden rounded-2xl border">
              {items.map((item) => (
                <li key={item.id} className="border-line border-b last:border-b-0">
                  <button
                    onClick={() => setSelectedId(item.id)}
                    aria-current={item.id === selectedId ? 'true' : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors ${item.id === selectedId ? 'bg-brand-subtle' : 'hover:bg-canvas'}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-body-strong truncate">{item.resident.name ?? '—'}</span>
                      <span className="text-caption text-ink-2 truncate">
                        {item.resident.unit_label ?? '—'} · {local(item.colony.name)}
                      </span>
                    </span>
                    <Chip tone={ageTone(item, now)}>
                      ⏱ {fill(t('ops_hours'), { x: hoursSince(item.submitted_at, now) })}
                    </Chip>
                  </button>
                </li>
              ))}
            </ul>
            {cursor && (
              <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                {t('load_more')}
              </Button>
            )}
          </div>

          {selected && (
            <Review
              key={selected.id}
              item={selected}
              now={now}
              onNext={next}
              onGone={(text) => {
                setMessage({ ok: false, text })
                drop(selected.id)
              }}
              onDecided={(text) => {
                setMessage({ ok: true, text })
                drop(selected.id)
              }}
              onError={fail}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** The open document: who sent it, the file, the checks and the decisions. */
function Review({
  item,
  now,
  onNext,
  onGone,
  onDecided,
  onError,
}: {
  item: OpsQueueItem
  now: number
  onNext: () => void
  onGone: (text: string) => void
  onDecided: (text: string) => void
  onError: (e: unknown) => string
}) {
  const { t, err, local } = useI18n()
  const [view, setView] = useState<DocumentView | null>(null)
  const [viewError, setViewError] = useState<string | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState<Decision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reasonRef = useRef<HTMLSelectElement>(null)

  const r = item.resident
  const unit = r.unit_label ?? t('ops_this_flat')
  const hours = hoursSince(item.submitted_at, now)
  const dueIn = Math.ceil((new Date(item.due_at).getTime() - now) / HOUR)

  // Opening a row opens its document (every view is in the audit log, as Swagger says).
  useEffect(() => {
    let live = true
    api<DocumentView>('GET', `${QUEUE}/${item.id}`)
      .then((v) => live && setView(v))
      .catch((e: unknown) => {
        if (!live) return
        const code = onError(e)
        if (code === 'NOT_FOUND') onGone(t('already_decided'))
        else setViewError(code)
      })
    return () => {
      live = false
    }
    // Runs again only when another document is opened.
  }, [item.id])

  const reasonText = reason === 'other' ? other.trim() : reason ? t(reason as Key) : ''

  async function decide(decision: Decision) {
    if (busy) return
    if (decision !== 'approve' && reasonText.length < 3) {
      setError('NEED_REASON')
      reasonRef.current?.focus()
      return
    }
    setBusy(decision)
    setError(null)
    try {
      await api<DocumentDecideResult>('POST', `${QUEUE}/${item.id}/decide`, {
        decision,
        ...(decision === 'approve' ? {} : { reason: reasonText }),
      })
      const done: Record<Decision, Key> = {
        approve: 'ops_approved',
        reject: 'ops_asked',
        reject_resident: 'ops_rejected',
      }
      onDecided(fill(t(done[decision]), { x: r.name ?? unit }))
    } catch (e) {
      const code = onError(e)
      if (code === 'INVALID_STATE_TRANSITION' || code === 'NOT_FOUND') onGone(t('already_decided'))
      else setError(code)
    } finally {
      setBusy(null)
    }
  }

  // A · approve, R · reject, J · next. Not while typing in the reason.
  const keys = useRef({ decide, onNext })
  keys.current = { decide, onNext }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable="true"]')) return
      const key = e.key.toLowerCase()
      if (key === 'a') void keys.current.decide('approve')
      else if (key === 'r') void keys.current.decide('reject_resident')
      else if (key === 'j') keys.current.onNext()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  const checks: { id: string; text: string }[] = [
    { id: 'name', text: t('ops_check_name') },
    { id: 'address', text: fill(t('ops_check_address'), { x: unit }) },
  ]
  if (item.doc_type === 'electricity_bill') checks.push({ id: 'recent', text: t('ops_check_bill') })
  if (item.doc_type === 'rent_agreement') checks.push({ id: 'recent', text: t('ops_check_agreement') })

  const flat = view?.same_flat ?? []
  const ownerClash = r.role === 'owner' && flat.some((m) => m.role === 'owner')
  const surname = lastName(r.name)
  const sameSurname = surname !== null && flat.some((m) => lastName(m.name) === surname)

  return (
    <Card className="flex min-w-0 flex-col gap-4 p-5 md:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar text={initials(r.name)} size={44} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-h2 break-words">
            {r.name ?? '—'} · {unit}
          </h2>
          <p className="text-caption text-ink-2">
            {local(item.colony.name)} · {t(claimsKey[r.role])} · {fill(t('ops_applied'), { x: hours })}
          </p>
        </div>
        {dueIn <= 0 ? (
          <Chip tone="danger">⏱ {fill(t('ops_over_sla'), { x: Math.max(1, -dueIn) })}</Chip>
        ) : (
          <Chip tone={dueIn <= 12 ? 'accent' : 'success'}>⏱ {fill(t('ops_due_in'), { x: dueIn })}</Chip>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,330px)_1fr]">
        <div className="flex flex-col gap-2">
          <div className="bg-muted flex h-[220px] items-center justify-center overflow-hidden rounded-[14px]">
            {view ? (
              view.content_type === 'application/pdf' ? (
                <iframe src={view.url} title={docLabel(view.doc_type, t)} className="size-full" />
              ) : (
                <img src={view.url} alt={docLabel(view.doc_type, t)} className="size-full object-contain" />
              )
            ) : viewError ? (
              <p className="text-caption text-danger px-4 text-center">{err(viewError)}</p>
            ) : (
              <span className="flex flex-col items-center gap-2">
                <img src={billsIcon} alt="" className="size-8 opacity-60 invert" />
                <span className="text-caption text-ink-2">{docLabel(item.doc_type, t)}</span>
              </span>
            )}
          </div>
          {view && (
            <p className="text-caption text-ink-2 flex flex-wrap items-center justify-between gap-x-3">
              <span>{docLabel(view.doc_type, t)}</span>
              <a
                href={view.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-label text-brand-ink underline-offset-2 hover:underline"
              >
                {t('open_new_tab')} ↗
              </a>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <p className="text-label text-ink-2">{t('ops_checks')}</p>
          {checks.map((c) => {
            const on = ticked.has(c.id)
            return (
              <button
                key={c.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() =>
                  setTicked((s) => {
                    const n = new Set(s)
                    if (on) n.delete(c.id)
                    else n.add(c.id)
                    return n
                  })
                }
                className="text-body flex cursor-pointer items-center gap-2 text-left"
              >
                <Icon src={on ? checkGreen : checkGrey} />
                <span>{c.text}</span>
              </button>
            )
          })}
          {view && r.role === 'owner' && (
            <p className={`text-body flex items-center gap-2 ${ownerClash ? 'text-danger' : ''}`}>
              <Icon src={ownerClash ? checkRed : checkGreen} />
              {fill(t('ops_check_owner'), { x: unit })}
            </p>
          )}
          {flat.length > 0 && (
            <p className="text-caption text-accent-ink">
              {fill(t('ops_flat_has'), {
                x: unit,
                n: flat.length,
                names: flat.map((m) => m.name ?? '—').join(', '),
              })}
              {sameSurname && ` ${t('ops_same_surname')}`}
            </p>
          )}
        </div>
      </div>

      <label className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('ops_reason')}</span>
        <select
          ref={reasonRef}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            if (error === 'NEED_REASON') setError(null)
          }}
          className={`border-line bg-surface text-body focus:border-brand h-[52px] cursor-pointer rounded-xl border px-3.5 outline-none ${reason ? 'text-ink' : 'text-ink-2'}`}
        >
          <option value="">{t('ops_choose_reason')}</option>
          {REASONS.map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
          <option value="other">{t('ops_reason_other')}</option>
        </select>
      </label>
      {reason === 'other' && (
        <input
          autoFocus
          value={other}
          maxLength={200}
          onChange={(e) => setOther(e.target.value)}
          placeholder={t('ops_reason_other_placeholder')}
          className="border-line text-body focus:border-brand h-[52px] rounded-xl border px-3.5 outline-none"
        />
      )}

      {error && <ErrorText>{error === 'NEED_REASON' ? t('ops_need_reason') : err(error)}</ErrorText>}

      <div className="flex flex-wrap items-center gap-3">
        <Button busy={busy === 'approve'} disabled={busy !== null} onClick={() => void decide('approve')}>
          {t('ops_approve_next')}
        </Button>
        <Button
          kind="danger-fill"
          busy={busy === 'reject_resident'}
          disabled={busy !== null}
          onClick={() => void decide('reject_resident')}
        >
          {t('ops_reject')}
        </Button>
        <Button
          kind="secondary"
          busy={busy === 'reject'}
          disabled={busy !== null}
          onClick={() => void decide('reject')}
        >
          {t('ask_another')}
        </Button>
        <span className="text-caption text-ink-2 ml-auto whitespace-pre max-lg:hidden">{t('ops_keys')}</span>
      </div>
    </Card>
  )
}
