import { useState } from 'react'
import type { MemberRow } from '../api/types'
import { DecideMessage, RejectDialog, useDecide } from '../decide'
import { fill, initials, requestedAgo, roleLabel, useI18n } from '../i18n'
import { docLabel, methodKey } from '../proof'
import { navigate } from '../router'
import { useColony, useSession } from '../session'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

/** RWA-03 Dashboard. Cards for modules that do not exist yet (bills, complaints) stay hidden. */
export function Dashboard() {
  const { t, lang, locale, err } = useI18n()
  const { state } = useSession()
  const { dash, error, reload } = useColony()
  const [rejecting, setRejecting] = useState<MemberRow | null>(null)
  const { decide, busy, message } = useDecide(() => setRejecting(null))

  const name = state.kind === 'ready' ? state.me.name?.split(' ')[0] : null
  const hour = new Date().getHours()
  const greeting = t(hour < 12 ? 'good_morning' : hour < 17 ? 'good_afternoon' : 'good_evening')
  const today = new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })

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

  const { approvals, colony } = dash
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">
          {greeting}
          {name && `, ${name}`}
        </h1>
        <p className="text-body text-ink-2">
          {today} · {t('today_sub')}
        </p>
      </header>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
        <Card className="shadow-card flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('pending_approvals')}</p>
          <p className="text-amount">{approvals.pending}</p>
          <p className="text-caption text-ink-2">
            {approvals.waiting_over_2_days > 0 && (
              <span className="text-accent-ink">
                {approvals.waiting_over_2_days} {t('waiting_long')} ·{' '}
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
          <p className="text-label text-ink-2">{t('members_card')}</p>
          <p className="text-amount">
            {colony.families} <span className="text-body text-ink-2">{t('families')}</span>
          </p>
          <p className="text-caption text-ink-2">
            {colony.people} {t('people')} · {colony.owners} {t('owners')} · {colony.tenants} {t('tenants')}
          </p>
        </Card>
        <Card className="shadow-card flex flex-col gap-2">
          <p className="text-label text-ink-2">{t('last_notice')}</p>
          {dash.last_notice ? (
            <>
              <p className="text-body-strong line-clamp-2">{dash.last_notice.title}</p>
              <div className="bg-muted h-2 overflow-hidden rounded-full">
                <div
                  className={`h-full rounded-full ${dash.last_notice.read_percent >= 80 ? 'bg-success' : 'bg-accent'}`}
                  style={{ width: `${dash.last_notice.read_percent}%` }}
                />
              </div>
              <p className="text-caption text-ink-2">
                {fill(t('last_notice_read'), {
                  x: dash.last_notice.read_percent,
                  read: dash.last_notice.read,
                  total: dash.last_notice.recipients,
                })}{' '}
                ·{' '}
                <button
                  onClick={() => navigate(`/notices?id=${dash.last_notice!.id}`)}
                  className="text-label text-brand-ink cursor-pointer"
                >
                  {t('see_who_read')}
                </button>
              </p>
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
      </div>

      <Card className="shadow-card flex flex-col gap-4">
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
                    <Chip tone={m.requested_method === 'vouch' ? 'brand' : 'accent'}>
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
