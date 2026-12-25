import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { AdminNotice, AdminNotices, NoticePriority, NoticeReads } from '../api/types'
import noticeIcon from '../assets/icons/notice.svg'
import { fill, initials, shortDate, timeAgo, useI18n, type Key } from '../i18n'
import { navigate, setQuery, useLocation } from '../router'
import { useColony } from '../session'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

export const PRIORITY_KEY: Record<NoticePriority, Key> = {
  normal: 'prio_normal',
  important: 'prio_important',
  urgent: 'prio_urgent',
}
const PRIORITY_TONE = { normal: 'muted', important: 'accent', urgent: 'danger' } as const

/** Green when most homes read it, kesariya otherwise (Figma RWA-07). */
const barColour = (p: number) => (p >= 80 ? 'bg-success' : 'bg-accent')

/** RWA-07 Notices: every notice with its read %, and the read report of the chosen one. */
export function Notices() {
  const { t, err } = useI18n()
  const { colonyId, reload: reloadDash } = useColony()
  const { query } = useLocation()
  const [list, setList] = useState<AdminNotices | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)

  const load = useCallback(async () => {
    try {
      setList(await api<AdminNotices>('GET', `/neighbourhoods/${colonyId}/admin/notices`))
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [colonyId])

  useEffect(() => {
    void load()
  }, [load])

  const loadMore = async () => {
    if (!list?.next_cursor) return
    setLoadingMore(true)
    try {
      const next = await api<AdminNotices>(
        'GET',
        `/neighbourhoods/${colonyId}/admin/notices?cursor=${encodeURIComponent(list.next_cursor)}`,
      )
      setList({ data: [...list.data, ...next.data], next_cursor: next.next_cursor })
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setLoadingMore(false)
    }
  }

  if (!list) {
    return error ? (
      <div className="flex max-w-[480px] flex-col items-start gap-3">
        <ErrorText>{err(error)}</ErrorText>
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </div>
    ) : (
      <Spinner />
    )
  }

  if (list.data.length === 0) return <FirstNotice />

  const chosenId = query.get('id') ?? list.data.find((n) => n.status === 'published')?.id ?? list.data[0]!.id
  const chosen = list.data.find((n) => n.id === chosenId)
  const changed = () => {
    void load()
    void reloadDash()
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-h1">{t('notices_title')}</h1>
          <p className="text-body text-ink-2">{t('notices_sub')}</p>
        </div>
        <Button onClick={() => navigate('/notices/new')}>{t('new_notice')}</Button>
      </header>

      {error && <ErrorText>{err(error)}</ErrorText>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_388px]">
        <div>
          <NoticeTable rows={list.data} chosenId={chosenId} />
          {list.next_cursor && (
            <div className="mt-4 flex justify-center">
              <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                {t('load_more')}
              </Button>
            </div>
          )}
        </div>
        {chosen && <NoticePanel key={chosen.id} notice={chosen} onChanged={changed} />}
      </div>
    </div>
  )
}

function NoticeTable({ rows, chosenId }: { rows: AdminNotice[]; chosenId: string }) {
  const { t, locale } = useI18n()
  const sent = (n: AdminNotice) => {
    if (!n.published_at) return null
    const d = new Date(n.published_at)
    return d.toDateString() === new Date().toDateString() ? t('today') : shortDate(n.published_at, locale)
  }
  const status = (n: AdminNotice) =>
    n.status === 'draft' ? <Chip>{t('draft')}</Chip> : n.expired ? <Chip>{t('expired')}</Chip> : null
  const readBar = (n: AdminNotice) =>
    n.status === 'draft' ? (
      <span className="text-caption text-ink-2">—</span>
    ) : (
      <span className="flex items-center gap-3">
        <span className="bg-muted h-2 w-[88px] overflow-hidden rounded-full">
          <span
            className={`block h-full rounded-full transition-[width] duration-500 ${barColour(n.read_percent)}`}
            style={{ width: `${n.read_percent}%` }}
          />
        </span>
        <span className="text-caption tabular-nums">{n.read_percent}%</span>
      </span>
    )

  return (
    <>
      {/* Phone and tablet: one card per notice. */}
      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((n) => (
          <li
            key={n.id}
            onClick={() => setQuery({ id: n.id })}
            className={`border-line flex cursor-pointer flex-col gap-2 rounded-2xl border p-4 ${n.id === chosenId ? 'bg-brand-subtle' : 'bg-surface'}`}
          >
            <p className="text-body-strong">{n.title}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={PRIORITY_TONE[n.priority]}>{t(PRIORITY_KEY[n.priority])}</Chip>
              {status(n)}
              {sent(n) && <span className="text-caption text-ink-2">{sent(n)}</span>}
              <span className="ml-auto">{readBar(n)}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="bg-surface border-line overflow-hidden rounded-2xl border max-md:hidden">
        <table className="w-full table-fixed border-collapse text-left">
          <thead className="bg-muted text-label text-ink-2">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t('col_notice')}</th>
              <th className="w-[110px] px-4 py-2.5 font-medium">{t('col_sent')}</th>
              <th className="w-[130px] px-4 py-2.5 font-medium">{t('col_priority')}</th>
              <th className="w-[170px] px-4 py-2.5 font-medium">{t('col_read')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr
                key={n.id}
                onClick={() => setQuery({ id: n.id })}
                aria-selected={n.id === chosenId}
                className={`border-line cursor-pointer border-t transition-colors ${n.id === chosenId ? 'bg-brand-subtle' : 'hover:bg-canvas'}`}
              >
                <td className="text-body px-4 py-3.5">
                  <span className="block truncate">{n.title}</span>
                </td>
                <td className="text-body px-4 py-3.5">{sent(n) ?? status(n)}</td>
                <td className="px-4 py-3.5">
                  <span className="flex flex-wrap gap-1">
                    <Chip tone={PRIORITY_TONE[n.priority]}>{t(PRIORITY_KEY[n.priority])}</Chip>
                    {n.status === 'published' && status(n)}
                  </span>
                </td>
                <td className="px-4 py-3.5">{readBar(n)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** Right side of RWA-07: read report for a sent notice, edit/delete for a draft. */
function NoticePanel({ notice, onChanged }: { notice: AdminNotice; onChanged: () => void }) {
  const { t, err, local, lang, locale } = useI18n()
  const [reads, setReads] = useState<NoticeReads | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const draft = notice.status === 'draft'

  useEffect(() => {
    if (draft) return
    let live = true
    const get = () =>
      api<NoticeReads>('GET', `/notices/${notice.id}/reads`)
        .then((r) => live && (setReads(r), setError(null)))
        .catch((e) => live && setError(e instanceof ApiError ? e.code : 'NETWORK'))
    void get()
    // The report should be at most a minute old while it stays open.
    const timer = setInterval(() => void get(), 60_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [notice.id, draft])

  const act = async (method: 'POST' | 'DELETE', path: string, confirmText: string) => {
    if (!confirm(confirmText)) return
    setBusy(true)
    try {
      await api(method, path)
      if (method === 'DELETE') setQuery({ id: null })
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setBusy(false)
    }
  }

  /** BE-35: app reminder (any notice, every 6 hours) or one SMS per unread home (urgent, once). */
  const remind = async (channel: 'push' | 'sms', homes: number) => {
    if (!confirm(fill(t(channel === 'sms' ? 'sms_confirm' : 'remind_confirm'), { x: homes }))) return
    setBusy(true)
    try {
      await api('POST', `/notices/${notice.id}/remind`, { channel })
      setReads(await api<NoticeReads>('GET', `/notices/${notice.id}/reads`))
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setBusy(false)
    }
  }
  const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })

  return (
    <Card className="shadow-card flex flex-col gap-4 xl:sticky xl:top-0">
      <h2 className="text-h2">{notice.title}</h2>
      {error && <ErrorText>{err(error)}</ErrorText>}

      {draft ? (
        <>
          <p className="text-body text-ink-2">{t('draft_panel')}</p>
          <div className="flex gap-2">
            <Button onClick={() => navigate(`/notices/${notice.id}/edit`)}>{t('edit_draft')}</Button>
            <Button
              kind="danger"
              busy={busy}
              onClick={() => void act('DELETE', `/notices/${notice.id}`, t('delete_confirm'))}
            >
              {t('delete_draft')}
            </Button>
          </div>
        </>
      ) : !reads ? (
        !error && <Spinner />
      ) : (
        <>
          <div className="flex items-baseline gap-3">
            <span className="text-amount">{reads.read_percent}%</span>
            <span className="text-body text-ink-2">
              {fill(t('read_of'), { read: reads.read, total: reads.total })}
            </span>
          </div>

          {reads.by_block.length > 0 && (
            <section className="flex flex-col gap-3">
              <h3 className="text-label text-ink-2">{t('by_block')}</h3>
              {reads.by_block.map((b) => (
                <div key={b.block_id ?? 'none'} className="flex items-center gap-3">
                  <span className="text-body w-24 shrink-0 truncate">
                    {b.block ? local(b.block) : t('no_block')}
                  </span>
                  <span className="bg-muted h-2 flex-1 overflow-hidden rounded-full">
                    <span
                      className={`block h-full rounded-full transition-[width] duration-500 ${barColour(b.read_percent)}`}
                      style={{ width: `${b.read_percent}%` }}
                    />
                  </span>
                  <span className="text-caption w-10 text-right tabular-nums">{b.read_percent}%</span>
                </div>
              ))}
            </section>
          )}

          <section className="flex flex-col gap-2">
            <h3 className="text-label text-ink-2">{fill(t('not_read_yet'), { x: reads.unread_count })}</h3>
            {reads.unread_count === 0 ? (
              <p className="text-body text-success-ink">{t('all_read')}</p>
            ) : (
              <ul className="flex max-h-[260px] flex-col gap-1 overflow-y-auto">
                {reads.unread.map((u) => (
                  <li key={u.unit_id} className="flex items-center gap-3 py-1">
                    <Avatar text={initials(u.name ?? u.unit_label)} />
                    <span className="text-body min-w-0 flex-1 truncate">{u.name ?? '—'}</span>
                    <span className="text-caption text-ink-2">{u.unit_label}</span>
                  </li>
                ))}
                {reads.unread_count > reads.unread.length && (
                  <li className="text-caption text-ink-2 py-1">
                    {fill(t('more_unread'), { x: reads.unread_count - reads.unread.length })}
                  </li>
                )}
              </ul>
            )}
          </section>

          {reads.reminders.sms_available ? (
            reads.reminders.sms_sent_at ? (
              <div className="flex flex-col gap-1">
                <p className="text-body">
                  {fill(t('sms_sent_line'), {
                    when: timeAgo(reads.reminders.sms_sent_at, lang),
                    sent: reads.reminders.sms?.sent ?? 0,
                    delivered: reads.reminders.sms?.delivered ?? 0,
                    failed: reads.reminders.sms?.failed ?? 0,
                  })}
                </p>
                {reads.reminders.sms_sent_by === 'auto' && (
                  <p className="text-caption text-ink-2">{t('sms_sent_auto')}</p>
                )}
              </div>
            ) : (
              reads.unread_count > 0 &&
              !notice.expired && (
                <div className="flex flex-col gap-2">
                  <Button full busy={busy} onClick={() => void remind('sms', reads.unread_count)}>
                    {fill(t('sms_unread'), { x: reads.unread_count })}
                  </Button>
                  <p className="text-caption text-ink-2">{t('sms_auto_hint')}</p>
                </div>
              )
            )
          ) : (
            reads.unread_count > 0 &&
            !notice.expired && (
              <div className="flex flex-col gap-2">
                <Button
                  full
                  busy={busy}
                  disabled={Boolean(
                    reads.reminders.push_next_at && Date.parse(reads.reminders.push_next_at) > Date.now(),
                  )}
                  onClick={() => void remind('push', reads.unread_count)}
                >
                  {fill(t('remind_app'), { x: reads.unread_count })}
                </Button>
                {reads.reminders.push_sent_at && (
                  <p className="text-caption text-ink-2">
                    {fill(t('remind_sent'), { when: timeAgo(reads.reminders.push_sent_at, lang) })}
                    {reads.reminders.push_next_at && Date.parse(reads.reminders.push_next_at) > Date.now() && (
                      <> {fill(t('remind_next'), { time: clock(reads.reminders.push_next_at) })}</>
                    )}
                  </p>
                )}
              </div>
            )
          )}

          <div className="border-line flex items-center justify-between gap-3 border-t pt-4">
            {notice.expired ? (
              <p className="text-caption text-ink-2">{t('taken_down_on')}</p>
            ) : (
              <Button
                kind="danger"
                busy={busy}
                onClick={() => void act('POST', `/notices/${notice.id}/expire`, t('take_down_confirm'))}
              >
                {t('take_down')}
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  )
}

/** RWA-S05: no notice yet. The chips open the composer with a ready text. */
function FirstNotice() {
  const { t } = useI18n()
  const templates = [
    ['water', 'tpl_water'],
    ['meeting', 'tpl_meeting'],
    ['maintenance', 'tpl_maintenance'],
  ] as const
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t('notices_title')}</h1>
        <p className="text-body text-ink-2">{t('first_notice_sub')}</p>
      </header>
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <span className="bg-brand-subtle relative flex size-24 items-center justify-center rounded-full">
          <span className="scale-150">
            <img src={noticeIcon} alt="" className="brightness-0" style={{ opacity: 0.45 }} />
          </span>
          <span className="bg-marigold absolute top-5 right-5 size-3 rounded-full" />
        </span>
        <h2 className="text-h2">{t('first_notice_title')}</h2>
        <p className="text-body text-ink-2 max-w-[440px]">{t('first_notice_body')}</p>
        <Button onClick={() => navigate('/notices/new')}>{t('write_notice')}</Button>
        <div className="flex flex-wrap justify-center gap-2">
          {templates.map(([id, key]) => (
            <button
              key={id}
              onClick={() => navigate(`/notices/new?template=${id}`)}
              className="text-caption bg-brand-subtle text-brand-ink hover:bg-muted cursor-pointer rounded-full px-3 py-1 transition-colors"
            >
              {t(key)}
            </button>
          ))}
        </div>
        <p className="text-caption text-ink-2">{t('tpl_hint')}</p>
      </div>
    </div>
  )
}
