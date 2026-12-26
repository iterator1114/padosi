import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { ColonyStatus, ComplaintItem, ComplaintList, MemberRow, StatusKind } from '../api/types'
import { DecideMessage, RejectDialog, useDecide } from '../decide'
import { fill, initials, requestedAgo, roleLabel, useI18n, type Key } from '../i18n'
import { docLabel, methodKey } from '../proof'
import { navigate } from '../router'
import { useColony, useSession } from '../session'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'
import { timeLimit } from './Complaints'
import { etaText, KINDS, stateText } from './Status'

/**
 * RWA-03 Dashboard: four number cards (pending approvals, last notice read, collections, open
 * complaints), "Needs your attention" on the left, Colony status and Recent complaints on the right.
 * The collections card waits for billing (the dashboard sends it as null).
 */
export function Dashboard() {
  const { t, lang, locale, err } = useI18n()
  const { state } = useSession()
  const { colonyId, dash, error, reload } = useColony()
  const [rejecting, setRejecting] = useState<MemberRow | null>(null)
  const { decide, busy, message } = useDecide(() => setRejecting(null))
  const [complaints, setComplaints] = useState<ComplaintItem[] | null>(null)
  const [status, setStatus] = useState<ColonyStatus | null>(null)

  const openCount = dash?.complaints?.open ?? 0
  useEffect(() => {
    api<ComplaintList>('GET', `/neighbourhoods/${colonyId}/tickets?sort=overdue`)
      .then((r) => setComplaints(r.data.filter((c) => c.status === 'open' || c.status === 'in_progress')))
      .catch(() => setComplaints([]))
  }, [colonyId, openCount])
  useEffect(() => {
    api<ColonyStatus>('GET', `/neighbourhoods/${colonyId}/status`)
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [colonyId])

  const name = state.kind === 'ready' ? state.me.name?.split(' ')[0] : null
  const hour = new Date().getHours()
  const greeting = t(hour < 12 ? 'good_morning' : hour < 17 ? 'good_afternoon' : 'good_evening')
  const today = new Date().toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })

  if (!dash) {
    return error ? (
      <div className="flex max-w-[480px] flex-col items-start gap-3">
        <ErrorText>{err(error)}</ErrorText>
        <Button onClick={() => void reload()}>{t('retry')}</Button>
      </div>
    ) : (
      <Spinner />
    )
  }

  const { approvals } = dash
  const oldest = complaints?.length
    ? complaints.reduce((a, b) => (a.created_at <= b.created_at ? a : b))
    : null

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1">
            {greeting}
            {name && `, ${name}${t('name_suffix')}`}
          </h1>
          <p className="text-body text-ink-2">
            {t('today_sub')} · {today}
          </p>
        </div>
        <Button onClick={() => navigate('/notices/new')}>{t('new_notice')}</Button>
      </header>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
        <Card className="shadow-card flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('pending_approvals')}</p>
          <p className="text-amount">{approvals.pending}</p>
          <p className="text-caption text-ink-2">
            {approvals.waiting_over_2_days > 0 && (
              <span className="text-accent-ink">
                {fill(t('waiting_n_long'), { n: approvals.waiting_over_2_days })} ·{' '}
              </span>
            )}
            <button
              onClick={() => navigate('/approvals')}
              className="text-label text-brand-ink cursor-pointer"
            >
              {t('review')}
            </button>
          </p>
        </Card>

        <Card className="shadow-card flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('last_notice_read_card')}</p>
          {dash.last_notice ? (
            <>
              <p className="text-amount">{dash.last_notice.read_percent}%</p>
              <div className="bg-muted h-2 overflow-hidden rounded-full">
                <div
                  className={`h-full rounded-full ${dash.last_notice.read_percent >= 50 ? 'bg-success' : 'bg-accent'}`}
                  style={{ width: `${dash.last_notice.read_percent}%` }}
                />
              </div>
              <button
                onClick={() => navigate(`/notices?id=${dash.last_notice!.id}`)}
                className="text-caption text-ink-2 hover:text-ink cursor-pointer truncate text-left"
              >
                {fill(t('notice_read_of'), {
                  title: dash.last_notice.title,
                  read: dash.last_notice.read,
                  total: dash.last_notice.recipients,
                })}
              </button>
            </>
          ) : (
            <p className="text-caption text-ink-2">
              {t('no_notice_yet')}{' '}
              <button
                onClick={() => navigate('/notices/new')}
                className="text-label text-brand-ink cursor-pointer"
              >
                {t('write_notice')}
              </button>
            </p>
          )}
        </Card>

        {/* "December collections" comes with billing: collections is null until then. */}

        {dash.complaints && (
          <Card className="shadow-card flex flex-col gap-2">
            <p className="text-label text-ink-2">{t('open_complaints')}</p>
            <p className="text-amount">{dash.complaints.open}</p>
            {dash.complaints.overdue > 0 && (
              <span className="w-fit">
                <Chip tone="danger">{fill(t('n_overdue'), { n: dash.complaints.overdue })}</Chip>
              </span>
            )}
            {oldest && (
              <button
                onClick={() => navigate(`/complaints/${oldest.id}`)}
                className="text-caption text-ink-2 hover:text-ink cursor-pointer truncate text-left"
              >
                {fill(t('oldest_complaint'), { x: oldest.title })}
              </button>
            )}
          </Card>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="shadow-card flex min-w-0 flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-h2">{t('needs_attention')}</h2>
            {approvals.pending > 0 && (
              <button
                onClick={() => navigate('/approvals')}
                className="text-label text-brand-ink cursor-pointer"
              >
                {t('view_all')} {approvals.pending} →
              </button>
            )}
          </div>
          <DecideMessage message={message} />
          {approvals.items.length === 0 ? (
            <p className="text-body text-ink-2 py-4">{t('all_clear')}</p>
          ) : (
            <ul className="divide-line flex flex-col divide-y">
              {approvals.items.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3">
                  <Avatar text={initials(m.name)} size={40} />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="text-body-strong truncate">{m.name ?? '—'}</p>
                    <p className="text-caption text-ink-2 truncate">
                      {m.unit_label ?? '—'} · {roleLabel(m.role, lang)} · {requestedAgo(m.requested_at, lang)}
                    </p>
                  </div>
                  {m.requested_method && (
                    <span className="max-md:hidden">
                      <Chip tone={m.requested_method === 'vouch' ? 'brand' : 'muted'}>
                        {m.document ? docLabel(m.document.doc_type, t) : t(methodKey[m.requested_method])}
                      </Chip>
                    </span>
                  )}
                  {/* On a phone the two buttons go on their own line, full width. */}
                  <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1">
                    <Button kind="secondary" onClick={() => setRejecting(m)} disabled={busy !== null}>
                      {t('reject')}
                    </Button>
                    <Button
                      busy={busy === `approve:${m.id}`}
                      disabled={busy !== null}
                      onClick={() => void decide([m.id], 'approve', undefined, `approve:${m.id}`)}
                    >
                      {t('approve')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-5">
          <StatusCard status={status} />
          <RecentComplaints items={complaints} />
        </div>
      </div>

      {rejecting && (
        <RejectDialog
          count={1}
          busy={busy !== null}
          onCancel={() => setRejecting(null)}
          onReject={(reason) => void decide([rejecting.id], 'reject', reason)}
        />
      )}
    </div>
  )
}

const TILE = {
  ok: 'bg-success-subtle text-success-ink',
  issue: 'bg-danger-subtle text-danger',
  repair: 'bg-accent-subtle text-accent-ink',
} as const

/** Colony status: four tiles. Water and power always; then whatever has a live report, then the rest. */
function StatusCard({ status }: { status: ColonyStatus | null }) {
  const { t, locale } = useI18n()
  const live = status?.current ?? []
  const reported = KINDS.filter((k) => live.some((s) => s.kind === k && s.state === 'issue'))
  const kinds = [...new Set<StatusKind>(['water', 'power', ...reported, ...KINDS])].slice(0, 4)
  return (
    <Card className="shadow-card flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-h2">{t('colony_status_card')}</h2>
        <button onClick={() => navigate('/status')} className="text-label text-brand-ink cursor-pointer">
          {t('update_arrow')}
        </button>
      </div>
      {!status ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {kinds.map((k) => {
            const s = live.find((x) => x.kind === k)
            const issue = s?.state === 'issue'
            const text = issue
              ? s.eta
                ? `${stateText(t, 'issue', k)} · ${fill(t('back_by'), { x: etaText(s.eta, locale) })}`
                : stateText(t, 'issue', k)
              : stateText(t, 'ok', k)
            const tone = !issue ? TILE.ok : k === 'lift' ? TILE.repair : TILE.issue
            return (
              <div key={k} className={`flex min-h-[72px] flex-col gap-1 rounded-xl p-3 ${tone}`}>
                <span className="text-caption opacity-80">{t(`kind_${k}` as Key)}</span>
                <span className="text-label">{text}</span>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

/** The three open complaints closest to (or past) their time limit. */
function RecentComplaints({ items }: { items: ComplaintItem[] | null }) {
  const { t } = useI18n()
  return (
    <Card className="shadow-card flex flex-col gap-3">
      <h2 className="text-h2">{t('recent_complaints')}</h2>
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="text-body text-ink-2">{t('no_open_complaints')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.slice(0, 3).map((c) => {
            const l = timeLimit(c, t)
            return (
              <li key={c.id}>
                <button
                  onClick={() => navigate(`/complaints/${c.id}`)}
                  className="hover:bg-canvas flex w-full cursor-pointer items-center gap-3 rounded-lg py-2 text-left"
                >
                  <span className="text-body min-w-0 flex-1 truncate">{c.title}</span>
                  <Chip tone={l.tone}>{l.tone === 'success' ? t('on_track') : l.text}</Chip>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
