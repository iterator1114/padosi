import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { ComplaintCategory, ComplaintItem, ComplaintList, ComplaintReport } from '../api/types'
import checkGreen from '../assets/icons/check-circle-green.svg'
import { fill, initials, useI18n, type Key } from '../i18n'
import { navigate, setQuery, useLocation } from '../router'
import { useColony } from '../session'
import { Avatar, Button, Chip, ErrorText, Spinner } from '../ui'

type Tab = 'open' | 'in_progress' | 'resolved' | 'all'
const TABS: { tab: Tab; label: Key }[] = [
  { tab: 'open', label: 'cp_open' },
  { tab: 'in_progress', label: 'cp_in_progress' },
  { tab: 'resolved', label: 'cp_resolved' },
  { tab: 'all', label: 'all' },
]

const CATEGORIES: ComplaintCategory[] = [
  'water',
  'lift',
  'electricity',
  'garbage',
  'parking',
  'security',
  'other',
]
export const CAT_LABEL: Record<ComplaintCategory, Key> = {
  water: 'cc_water',
  lift: 'cc_lift',
  electricity: 'cc_electricity',
  garbage: 'cc_garbage',
  parking: 'cc_parking',
  security: 'cc_security',
  other: 'cc_other',
}

const HOUR = 3_600_000
export const DAY = 24 * HOUR
const IST = 5.5 * HOUR
export const indiaDate = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10)

const select =
  'text-label border-line text-ink bg-surface focus:border-brand h-10 cursor-pointer rounded-xl border px-3.5 outline-none'

/**
 * RWA-12 Complaint inbox: open complaints, most overdue first, with Open / In progress / Resolved / All
 * chips and Category / Assignee filters. The detail (RWA-13) opens from a row.
 */
export function Complaints() {
  const { t, err } = useI18n()
  const { colonyId } = useColony()
  const { query } = useLocation()
  const tab = (TABS.find((x) => x.tab === query.get('status'))?.tab ?? 'open') as Tab
  const category = query.get('category') ?? ''
  const assignee = query.get('assignee') ?? ''

  const [page, setPage] = useState<ComplaintList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [avgDays, setAvgDays] = useState<number | null>(null)

  const fetchPage = useCallback(
    (cursor?: string) => {
      const q = new URLSearchParams({ sort: tab === 'open' || tab === 'in_progress' ? 'overdue' : 'newest' })
      if (tab !== 'all') q.set('status', tab)
      if (category) q.set('category', category)
      if (assignee) q.set('assignee', assignee)
      if (cursor) q.set('cursor', cursor)
      return api<ComplaintList>('GET', `/neighbourhoods/${colonyId}/tickets?${q}`)
    },
    [colonyId, tab, category, assignee],
  )

  useEffect(() => {
    let live = true
    setError(null)
    setPage(null)
    fetchPage()
      .then((p) => live && setPage(p))
      .catch((e) => live && setError(e instanceof ApiError ? e.code : 'NETWORK'))
    return () => {
      live = false
    }
  }, [fetchPage])

  const filtered = Boolean(category || assignee)
  const allClear = page !== null && tab === 'open' && !filtered && page.data.length === 0

  // "Average fix time this month" under the all-clear message.
  useEffect(() => {
    if (!allClear) return
    const month = new Date().toISOString().slice(0, 7)
    api<ComplaintReport>('GET', `/neighbourhoods/${colonyId}/tickets/report?month=${month}`)
      .then((r) =>
        setAvgDays(r.avg_resolve_hours === null ? null : Math.round((r.avg_resolve_hours / 24) * 10) / 10),
      )
      .catch(() => setAvgDays(null))
  }, [allClear, colonyId])

  async function loadMore() {
    if (!page?.next_cursor) return
    setLoadingMore(true)
    try {
      const next = await fetchPage(page.next_cursor)
      setPage({ ...next, data: [...page.data, ...next.data] })
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setLoadingMore(false)
    }
  }

  const count = (x: Tab) => (page && x !== 'all' ? page.counts[x] : null)

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t('nav_complaints')}</h1>
        <p className="text-body text-ink-2">{t('cp_sub')}</p>
      </header>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="-mx-4 flex flex-1 gap-2 overflow-x-auto px-4 md:mx-0 md:gap-3 md:px-0">
          {TABS.map((x) => {
            const n = count(x.tab)
            return (
              <button
                key={x.tab}
                onClick={() => setQuery({ status: x.tab === 'open' ? null : x.tab })}
                aria-pressed={tab === x.tab}
                className={`text-label h-9 shrink-0 cursor-pointer rounded-full px-4 whitespace-nowrap transition-colors ${tab === x.tab ? 'bg-brand text-white' : 'bg-surface border-line text-ink hover:bg-canvas border'}`}
              >
                {t(x.label)}
                {n !== null && ` · ${n}`}
              </button>
            )
          })}
        </div>
        {!allClear && (
          <div className="flex gap-3">
            <select
              value={category}
              onChange={(e) => setQuery({ category: e.target.value || null })}
              aria-label={t('cp_category')}
              className={select}
            >
              <option value="">{category ? t('cp_all_categories') : t('cp_category')}</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(CAT_LABEL[c])}
                </option>
              ))}
            </select>
            <select
              value={assignee}
              onChange={(e) => setQuery({ assignee: e.target.value || null })}
              aria-label={t('cp_assignee')}
              className={select}
            >
              <option value="">{assignee ? t('cp_all_assignees') : t('cp_assignee')}</option>
              {(page?.assignees ?? []).map((a) => (
                <option key={a.name} value={a.name}>
                  {[a.name, a.role].filter(Boolean).join(' · ')}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && <ErrorText>{err(error)}</ErrorText>}

      {!page ? (
        !error && <Spinner />
      ) : allClear ? (
        <AllClear avgDays={avgDays} onResolved={() => setQuery({ status: 'resolved' })} />
      ) : (
        <div>
          {/* Phone: one card per complaint. */}
          <ul className="flex flex-col gap-3 md:hidden">
            {page.data.map((c) => (
              <li
                key={c.id}
                onClick={() => navigate(`/complaints/${c.id}`)}
                className="bg-surface border-line flex cursor-pointer flex-col gap-2 rounded-2xl border p-4"
              >
                <div className="flex items-start gap-3">
                  <span className="text-caption text-ink-2 pt-0.5 tabular-nums">#{c.number}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-body-strong">{c.title}</p>
                    <p className="text-caption text-ink-2">{subline(c, t)}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <TimeLimit c={c} />
                  <Raised iso={c.created_at} />
                  <span className="text-caption text-brand-ink ml-auto">▲ {c.affected_count}</span>
                </div>
                <Assignee c={c} />
              </li>
            ))}
          </ul>

          <div className="bg-surface border-line overflow-hidden rounded-2xl border max-md:hidden">
            <table className="w-full table-fixed border-collapse text-left">
              <thead className="bg-muted text-label text-ink-2">
                <tr>
                  <th className="w-[72px] px-4 py-2.5 font-medium">#</th>
                  <th className="px-4 py-2.5 font-medium">{t('cp_col_complaint')}</th>
                  <th className="w-[120px] px-4 py-2.5 font-medium max-lg:hidden">{t('cp_col_raised')}</th>
                  <th className="w-[140px] px-4 py-2.5 font-medium">{t('cp_col_limit')}</th>
                  <th className="w-[200px] px-4 py-2.5 font-medium">{t('cp_col_assigned')}</th>
                  <th className="w-[100px] px-4 py-2.5 font-medium max-xl:hidden">{t('cp_col_affected')}</th>
                </tr>
              </thead>
              <tbody>
                {page.data.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => navigate(`/complaints/${c.id}`)}
                    className="border-line hover:bg-canvas cursor-pointer border-t transition-colors"
                  >
                    <td className="text-body text-ink-2 px-4 py-3.5 tabular-nums">#{c.number}</td>
                    <td className="px-4 py-3.5">
                      <p className="text-body-strong truncate">{c.title}</p>
                      <p className="text-caption text-ink-2 truncate">{subline(c, t)}</p>
                    </td>
                    <td className="text-body px-4 py-3.5 max-lg:hidden">
                      <Raised iso={c.created_at} />
                    </td>
                    <td className="px-4 py-3.5">
                      <TimeLimit c={c} />
                    </td>
                    <td className="px-4 py-3.5">
                      <Assignee c={c} />
                    </td>
                    <td className="text-label text-brand-ink px-4 py-3.5 max-xl:hidden">
                      <span aria-label={fill(t('cp_affected'), { n: c.affected_count })}>
                        ▲ {c.affected_count}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {page.data.length === 0 && (
            <p className="text-body text-ink-2 bg-surface border-line rounded-2xl border p-8 text-center md:-mt-px md:rounded-t-none">
              {t('cp_none')}
            </p>
          )}
          {page.next_cursor && (
            <div className="mt-4 flex justify-center">
              <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                {t('load_more')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** "Water · C-207": category and the raiser's flat. */
function subline(c: ComplaintItem, t: (k: Key) => string) {
  return [t(CAT_LABEL[c.category]), c.raised_by?.flat ?? c.location_text].filter(Boolean).join(' · ')
}

/** "8:10 am" in English, "सुबह 8:10" in Hindi (India time). */
export function clock(iso: string, lang: 'en' | 'hi') {
  const d = new Date(iso)
  const text = d.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
  if (lang === 'en') return text.replace(/\s?([ap])\.?m\.?$/i, ' $1m').toLowerCase()
  const h = Number(d.toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }))
  const part = h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात'
  return `${part} ${text.replace(/\s?[ap]\.?m\.?$/i, '')}`
}

/** "8:10 am" today, "Yesterday", "2 days ago". */
function Raised({ iso }: { iso: string }) {
  const { t, lang } = useI18n()
  const today = indiaDate(Date.now())
  const day = indiaDate(new Date(iso).getTime())
  if (day === today) return <span>{clock(iso, lang)}</span>
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY)
  return <span>{days === 1 ? t('yesterday') : fill(t('cp_days_ago'), { n: days })}</span>
}

type Tone = 'danger' | 'accent' | 'success' | 'muted'

/** "Overdue 1 day" (red), "Due today" (amber), "2 days left" (green); resolved and closed say so. */
export function timeLimit(c: ComplaintItem, t: (k: Key) => string): { text: string; tone: Tone } {
  if (c.status === 'resolved') return { text: t('cp_resolved'), tone: 'success' }
  if (c.status === 'closed') return { text: t('cp_closed'), tone: 'muted' }
  const due = new Date(c.sla_due_at).getTime()
  const now = Date.now()
  if (c.overdue || due <= now) {
    const late = now - due
    if (late >= DAY) {
      const n = Math.floor(late / DAY)
      return { text: n === 1 ? t('cp_overdue_day') : fill(t('cp_overdue_days'), { n }), tone: 'danger' }
    }
    const n = Math.max(1, Math.floor(late / HOUR))
    return { text: n === 1 ? t('cp_overdue_hr') : fill(t('cp_overdue_hrs'), { n }), tone: 'danger' }
  }
  const days = Math.round((Date.parse(indiaDate(due)) - Date.parse(indiaDate(now))) / DAY)
  if (days <= 0) return { text: t('cp_due_today'), tone: 'accent' }
  return { text: days === 1 ? t('cp_day_left') : fill(t('cp_days_left'), { n: days }), tone: 'success' }
}

function TimeLimit({ c }: { c: ComplaintItem }) {
  const { t } = useI18n()
  const l = timeLimit(c, t)
  return <Chip tone={l.tone}>{l.text}</Chip>
}

/** "RM Ramesh · Plumber", or "+ Assign" when nobody is on it yet. */
function Assignee({ c }: { c: ComplaintItem }) {
  const { t } = useI18n()
  if (!c.assignee) return <span className="text-label text-brand-ink">{t('cp_assign')}</span>
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar text={initials(c.assignee.name)} />
      <span className="text-body truncate">
        {[c.assignee.name, c.assignee.role].filter(Boolean).join(' · ')}
      </span>
    </span>
  )
}

/** No open complaints: a green tick, the month's average fix time, and a way to the resolved ones. */
function AllClear({ avgDays, onResolved }: { avgDays: number | null; onResolved: () => void }) {
  const { t, locale } = useI18n()
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <span className="bg-success-subtle relative mb-2 inline-flex size-[72px] items-center justify-center rounded-full">
        <img src={checkGreen} alt="" className="size-9" />
        <span className="bg-accent absolute top-1 left-2 size-2 rounded-full" />
        <span className="bg-brand absolute top-3 right-1 size-1.5 rounded-full" />
        <span className="bg-accent absolute right-2 bottom-2 size-1.5 rounded-full" />
      </span>
      <h2 className="text-h2">{t('cp_none_open')}</h2>
      <p className="text-body text-ink-2">
        {avgDays === null
          ? t('cp_none_open_plain')
          : fill(t('cp_none_open_avg'), { x: avgDays.toLocaleString(locale) })}
      </p>
      <Button kind="outline-brand" onClick={onResolved}>
        {t('cp_see_resolved')}
      </Button>
    </div>
  )
}
