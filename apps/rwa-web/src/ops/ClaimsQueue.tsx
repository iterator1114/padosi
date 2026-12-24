import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { ClaimDetail, ClaimQueue, ClaimQueueItem } from '../api/types'
import billsIcon from '../assets/icons/bills.svg'
import { DecideMessage } from '../decide'
import { fill, initials, useI18n, type Key } from '../i18n'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

const QUEUE = '/admin/rwa-claims'
const HOUR = 3_600_000

const hoursSince = (iso: string, now: number) =>
  Math.max(0, Math.floor((now - new Date(iso).getTime()) / HOUR))

/** Green for the first 12 hours, amber up to the 24-hour target, red after it. */
const ageTone = (iso: string, now: number) => {
  const h = hoursSince(iso, now)
  return h >= 24 ? ('danger' as const) : h >= 12 ? ('accent' as const) : ('success' as const)
}

/**
 * Padosi team review of RWA admin claims (BE-24, rule BR-05). Left: open claims, oldest first.
 * Right: the claimant, their proof, the committee members to call, and approve / reject.
 */
export function ClaimsQueue({
  onCount,
  onForbidden,
}: {
  onCount: (n: number) => void
  onForbidden: () => void
}) {
  const { t, err, local } = useI18n()
  const [items, setItems] = useState<ClaimQueueItem[]>([])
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
      const q = await api<ClaimQueue>('GET', QUEUE)
      setItems(q.data)
      setCursor(q.next_cursor)
      setError(null)
      setSelectedId((id) => (id && q.data.some((i) => i.id === id) ? id : (q.data[0]?.id ?? null)))
    } catch (e) {
      setError(fail(e))
    } finally {
      setLoading(false)
    }
  }, [fail])

  useEffect(() => {
    void load()
    const refresh = setInterval(() => void load(), 120_000)
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      clearInterval(refresh)
      clearInterval(clock)
    }
  }, [load])

  useEffect(() => onCount(items.length), [items.length, onCount])

  async function loadMore() {
    if (!cursor) return
    setLoadingMore(true)
    try {
      const q = await api<ClaimQueue>('GET', `${QUEUE}?cursor=${encodeURIComponent(cursor)}`)
      setItems((list) => [...list, ...q.data.filter((i) => !list.some((x) => x.id === i.id))])
      setCursor(q.next_cursor)
    } catch (e) {
      setMessage({ ok: false, text: err(fail(e)) })
    } finally {
      setLoadingMore(false)
    }
  }

  /** Takes a decided (or already gone) claim out of the list and opens the next one. */
  function drop(id: string) {
    const at = items.findIndex((i) => i.id === id)
    const rest = items.filter((i) => i.id !== id)
    setItems(rest)
    setSelectedId(rest[Math.min(Math.max(at, 0), rest.length - 1)]?.id ?? null)
  }

  const selected = items.find((i) => i.id === selectedId) ?? null

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('ops_claims_title')}</h1>
        <p className="text-body text-ink-2">{t('ops_claims_sub')}</p>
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
          <h2 className="text-h2">{t('ops_claims_empty_title')}</h2>
          <p className="text-body text-ink-2">{t('ops_claims_empty_body')}</p>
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
                      <span className="text-body-strong truncate">
                        {item.claimant.name ?? '—'} · {t(`pos_${item.position}` as Key)}
                      </span>
                      <span className="text-caption text-ink-2 truncate">{local(item.colony.name)}</span>
                    </span>
                    {item.other_claims > 0 && <Chip tone="danger">⚠</Chip>}
                    <Chip tone={ageTone(item.created_at, now)}>
                      ⏱ {fill(t('ops_hours'), { x: hoursSince(item.created_at, now) })}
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

/** The open claim. Opening it loads the full numbers and the proof links (in the audit log). */
function Review({
  item,
  now,
  onGone,
  onDecided,
  onError,
}: {
  item: ClaimQueueItem
  now: number
  onGone: (text: string) => void
  onDecided: (text: string) => void
  onError: (e: unknown) => string
}) {
  const { t, err, local } = useI18n()
  const [detail, setDetail] = useState<ClaimDetail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)

  const c = item.claimant
  const who = c.name ?? c.unit_label ?? '—'
  const position = t(`pos_${item.position}` as Key)

  useEffect(() => {
    let live = true
    api<ClaimDetail>('GET', `${QUEUE}/${item.id}`)
      .then((d) => live && setDetail(d))
      .catch((e: unknown) => {
        if (!live) return
        const code = onError(e)
        if (code === 'NOT_FOUND') onGone(t('already_decided'))
        else setDetailError(code)
      })
    return () => {
      live = false
    }
    // Runs again only when another claim is opened.
  }, [item.id])

  async function decide(decision: 'approve' | 'reject') {
    if (busy) return
    if (decision === 'reject' && reason.trim().length < 3) {
      setError(t('ops_claim_need_reason'))
      reasonRef.current?.focus()
      return
    }
    setBusy(decision)
    setError(null)
    try {
      await api('POST', `${QUEUE}/${item.id}/decide`, {
        decision,
        ...(decision === 'reject' ? { reason: reason.trim() } : {}),
      })
      onDecided(fill(t(decision === 'approve' ? 'ops_claim_approved' : 'ops_claim_rejected'), { x: who }))
    } catch (e) {
      const code = onError(e)
      if (code === 'NOT_FOUND') onGone(t('already_decided'))
      else if (code === 'INVALID_STATE_TRANSITION') setError(t('ops_claim_conflict'))
      else setError(err(code))
    } finally {
      setBusy(null)
    }
  }

  const flat = [c.unit_label, local(c.block)].filter(Boolean).join(' · ') || '—'

  return (
    <Card className="flex min-w-0 flex-col gap-4 p-5 md:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar text={initials(c.name)} size={44} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-h2 break-words">
            {c.name ?? '—'} · {flat}
          </h2>
          <p className="text-caption text-ink-2">
            {local(item.colony.name)} · {fill(t('ops_claim_wants'), { x: position })} ·{' '}
            {fill(t('ops_applied'), { x: hoursSince(item.created_at, now) })}
          </p>
        </div>
        <Chip tone={c.home_status === 'verified' ? 'success' : 'accent'}>
          {t(c.home_status === 'verified' ? 'ops_claim_home_verified' : 'ops_claim_home_pending')}
        </Chip>
      </div>

      {detail?.claimant_phone ? (
        <a
          href={`tel:${detail.claimant_phone}`}
          className="text-body-strong text-brand-ink self-start underline-offset-2 hover:underline"
        >
          📞 {t('ops_claim_call')} {detail.claimant_phone}
        </a>
      ) : (
        c.phone_masked && <p className="text-body text-ink-2">{c.phone_masked}</p>
      )}

      {item.other_claims > 0 && (
        <div className="bg-danger-subtle text-danger rounded-xl px-3.5 py-2.5">
          <p className="text-label">{fill(t('ops_claim_dispute'), { x: item.other_claims })}</p>
          {detail && detail.others.length > 0 && (
            <ul className="text-caption pt-1">
              {detail.others.map((o) => (
                <li key={o.id}>
                  {o.name ?? '—'} · {t(`pos_${o.position}` as Key)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {item.current_admins > 0 && (
        <p className="text-caption bg-accent-subtle text-accent-ink rounded-xl px-3.5 py-2.5">
          {fill(t('ops_claim_change'), { x: item.current_admins })}
        </p>
      )}

      {detailError && <ErrorText>{err(detailError)}</ErrorText>}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('ops_claim_proof')}</p>
          {!detail ? (
            !detailError && <Spinner />
          ) : detail.proof.length === 0 ? (
            <p className="text-body text-ink-2">{t('ops_claim_no_proof')}</p>
          ) : (
            detail.proof.map((p, i) => (
              <div key={p.url} className="flex flex-col gap-1">
                <div className="bg-muted flex h-[200px] items-center justify-center overflow-hidden rounded-[14px]">
                  {p.content_type === 'application/pdf' ? (
                    <iframe
                      src={p.url}
                      title={fill(t('ops_claim_file_n'), { x: i + 1 })}
                      className="size-full"
                    />
                  ) : p.content_type.startsWith('image/') ? (
                    <img
                      src={p.url}
                      alt={fill(t('ops_claim_file_n'), { x: i + 1 })}
                      className="size-full object-contain"
                    />
                  ) : (
                    <img src={billsIcon} alt="" className="size-8 opacity-60 invert" />
                  )}
                </div>
                <p className="text-caption text-ink-2 flex justify-between gap-3">
                  <span>{fill(t('ops_claim_file_n'), { x: i + 1 })}</span>
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-label text-brand-ink underline-offset-2 hover:underline"
                  >
                    {t('open_new_tab')} ↗
                  </a>
                </p>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('ops_claim_members')}</p>
          {detail && detail.member_phones_full.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {detail.member_phones_full.map((p) => (
                <li key={p}>
                  <a
                    href={`tel:${p}`}
                    className="text-body text-brand-ink underline-offset-2 hover:underline"
                  >
                    📞 {p}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body text-ink-2">—</p>
          )}
        </div>
      </div>

      <label className="flex flex-col gap-2">
        <span className="text-label text-ink-2">{t('ops_claim_reason')}</span>
        <textarea
          ref={reasonRef}
          rows={2}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('ops_claim_reason_placeholder')}
          className="border-line text-body focus:border-brand placeholder:text-ink-2 resize-none rounded-xl border px-3.5 py-2.5 outline-none"
        />
      </label>

      {error && <ErrorText>{error}</ErrorText>}

      <div className="flex flex-wrap items-center gap-3">
        <Button busy={busy === 'approve'} disabled={busy !== null} onClick={() => void decide('approve')}>
          {t('ops_claim_approve')}
        </Button>
        <Button
          kind="danger-fill"
          busy={busy === 'reject'}
          disabled={busy !== null}
          onClick={() => void decide('reject')}
        >
          {t('ops_reject')}
        </Button>
      </div>
    </Card>
  )
}
