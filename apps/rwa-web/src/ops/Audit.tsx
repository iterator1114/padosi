import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, download } from '../api/client'
import type { AuditEntry, AuditList } from '../api/types'
import { fill, useI18n, type Key } from '../i18n'
import { Button, Card, Chip, ErrorText, Spinner } from '../ui'
import { Field } from './AppConfig'

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

type Tone = 'muted' | 'brand' | 'success' | 'danger' | 'accent'

/** CON-13 "Action" picker: one choice can cover several actions ("flag." = every flag action). */
const ACTION_CHOICES: { value: string; label: Key }[] = [
  { value: '', label: 'au_any_action' },
  { value: 'user.phone_revealed', label: 'au_a_reveal' },
  { value: 'user.suspended,user.banned,user.restored,user.sessions_ended', label: 'au_g_account' },
  { value: 'flag.', label: 'au_g_flags' },
  { value: 'post.removed_by_admin,comment.removed_by_admin', label: 'au_g_removed' },
  {
    value: 'membership.approved,membership.rejected,document.approved,document.rejected',
    label: 'au_g_verification',
  },
  { value: 'membership.admin_roles_changed,rwa.committee_changed', label: 'au_g_roles' },
  { value: 'rwa_claim.', label: 'au_g_claims' },
  { value: 'colony.', label: 'au_g_colonies' },
  { value: 'banner.,config.,legal.', label: 'au_g_app' },
  { value: 'staff.,audit.', label: 'au_g_console' },
]

/** The chip in the Action column. Unknown actions show as they are. */
const ACTIONS: Record<string, [Key, Tone]> = {
  'user.phone_revealed': ['au_a_reveal', 'accent'],
  'user.suspended': ['au_a_suspended', 'danger'],
  'user.banned': ['au_a_banned', 'danger'],
  'user.restored': ['au_a_restored', 'success'],
  'user.sessions_ended': ['au_a_logged_out', 'muted'],
  'flag.created': ['au_a_flag_added', 'brand'],
  'post.removed_by_admin': ['au_a_post_removed', 'danger'],
  'comment.removed_by_admin': ['au_a_comment_removed', 'danger'],
  'membership.approved': ['au_a_verified', 'success'],
  'document.approved': ['au_a_verified', 'success'],
  'membership.rejected': ['au_a_not_verified', 'danger'],
  'document.rejected': ['au_a_not_verified', 'danger'],
  'ticket.escalated': ['au_a_escalated', 'muted'],
  'complaint.escalated': ['au_a_escalated', 'muted'],
  'membership.admin_roles_changed': ['au_a_role', 'brand'],
  'rwa.committee_changed': ['au_a_role', 'brand'],
  'rwa_claim.approved': ['au_a_claim_ok', 'success'],
  'rwa_claim.rejected': ['au_a_claim_no', 'danger'],
  'banner.published': ['au_a_banner_on', 'accent'],
  'banner.ended': ['au_a_banner_off', 'muted'],
  'legal.published': ['au_a_legal', 'brand'],
  'config.updated': ['au_a_config', 'brand'],
  'colony.created': ['au_a_colony', 'brand'],
  'staff.mfa_ok': ['au_a_console_login', 'muted'],
  'staff.mfa_enrolled': ['au_a_mfa', 'muted'],
  'staff.mfa_setup': ['au_a_mfa', 'muted'],
  'audit.exported': ['au_a_exported', 'muted'],
}

/** Words before a short id: "Post p_55a1", "Complaint #214". */
const TYPE_WORD: Record<string, Key> = {
  post: 'au_t_post',
  comment: 'au_t_comment',
  notice: 'au_t_notice',
  ticket: 'au_t_ticket',
  app_banner: 'au_t_banner',
  app_config: 'au_t_config',
  session: 'au_t_session',
}

const WHEN = [
  { value: 'today', label: 'au_today', days: 0 },
  { value: '7', label: 'au_7d', days: 7 },
  { value: '30', label: 'au_30d', days: 30 },
  { value: 'all', label: 'au_all_time', days: null },
] as const satisfies readonly { value: string; label: Key; days: number | null }[]

type Filters = { actor: string; action: string; target: string; when: (typeof WHEN)[number]['value'] }

/** "from" for the API: a day in India, counted back from today. */
function fromDay(when: Filters['when']) {
  const days = WHEN.find((w) => w.value === when)!.days
  if (days === null) return null
  const d = new Date(Date.now() + 5.5 * 3_600_000 - days * 86_400_000)
  return d.toISOString().slice(0, 10)
}

function queryOf(f: Filters, cursor?: string) {
  const q = new URLSearchParams()
  if (f.actor) q.set('actor', f.actor)
  if (f.action) q.set('action', f.action)
  if (f.target.trim().length >= 2) q.set('target', f.target.trim())
  const from = fromDay(f.when)
  if (from) q.set('from', from)
  if (cursor) q.set('cursor', cursor)
  return q.toString()
}

/**
 * CON-13 Audit log: who did what, to what, and why. Filters on top, newest first, a row opens its
 * IP and before / after values. "Export CSV" is in the page header (System).
 */
export function AuditTab({ onForbidden, exportAsk }: { onForbidden: () => void; exportAsk: number }) {
  const { t, err, local, locale } = useI18n()
  const [filters, setFilters] = useState<Filters>({ actor: '', action: '', target: '', when: '7' })
  const [typed, setTyped] = useState('')
  const [data, setData] = useState<AuditList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'load' | 'more' | 'export' | null>('load')
  const [open, setOpen] = useState<string | null>(null)
  const set = (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p }))

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return e instanceof ApiError && e.details.issues?.[0] ? e.details.issues[0].message : err(code)
    },
    [onForbidden, err],
  )

  // The target box searches a moment after typing stops.
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.target === typed ? f : { ...f, target: typed })), 400)
    return () => clearTimeout(id)
  }, [typed])

  useEffect(() => {
    let live = true
    setBusy('load')
    setError(null)
    api<AuditList>('GET', `/admin/audit-log?${queryOf(filters)}`)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(fail(e)))
      .finally(() => live && setBusy(null))
    return () => {
      live = false
    }
  }, [filters, fail])

  async function more() {
    if (!data?.next_cursor) return
    setBusy('more')
    try {
      const r = await api<AuditList>('GET', `/admin/audit-log?${queryOf(filters, data.next_cursor)}`)
      setData({ ...r, data: [...data.data, ...r.data] })
    } catch (e) {
      setError(fail(e))
    } finally {
      setBusy(null)
    }
  }

  // "Export CSV" in the header asks by bumping exportAsk.
  const asked = useRef(exportAsk)
  useEffect(() => {
    if (exportAsk === asked.current) return
    asked.current = exportAsk
    setBusy('export')
    download(`/admin/audit-log/export?${queryOf(filters)}`, 'padosi-audit.csv')
      .catch((e) => setError(fail(e)))
      .finally(() => setBusy(null))
  }, [exportAsk, filters, fail])

  const time = (iso: string) => {
    const d = new Date(iso)
    const clock = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
    const today = new Date()
    const yesterday = new Date(today.getTime() - 86_400_000)
    if (d.toDateString() === today.toDateString()) return `${t('au_today_at')} ${clock}`
    if (d.toDateString() === yesterday.toDateString()) return `${t('au_yesterday_at')} ${clock}`
    return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${clock}`
  }

  const who = (e: AuditEntry) => {
    if (e.actor.kind === 'system') return t('au_system')
    const role =
      e.actor.kind === 'team'
        ? e.actor.role === 'ops'
          ? t('au_role_ops')
          : (e.actor.role ?? t('au_team'))
        : e.actor.kind === 'rwa'
          ? 'RWA'
          : t('au_resident')
    return [e.actor.name || t('au_no_name'), role].join(' · ')
  }

  const action = (e: AuditEntry): [string, Tone] => {
    if (e.action === 'flag.changed') {
      const on = (e.after as { enabled?: boolean | null } | null)?.enabled
      return on === true
        ? [t('au_a_flag_on'), 'brand']
        : on === false
          ? [t('au_a_flag_off'), 'muted']
          : [t('au_a_rule_removed'), 'muted']
    }
    const known = ACTIONS[e.action]
    return known ? [t(known[0]), known[1]] : [e.action, 'muted']
  }

  const target = (e: AuditEntry) => {
    const x = e.target
    const word = x.type ? TYPE_WORD[x.type] : undefined
    const head = word ? [t(word), x.ref].filter(Boolean).join(' ') : null
    const scope =
      x.scope === 'country'
        ? t('ff_all')
        : x.scope === 'cohort'
          ? t(x.ref === 'live' ? 'ff_live' : 'ff_pilot')
          : null
    const parts = word
      ? [head, local(x.place)]
      : [x.name, x.scope === 'cohort' ? null : x.ref, local(x.place) || scope]
    return parts.filter(Boolean).join(' · ') || '—'
  }

  const reason = (r: string | null) =>
    r
      ? r
          .split(' · ')
          .map((p) =>
            p === 'police' || p === 'callback' || p === 'safety' ? t(`usr_reason_${p}` as Key) : p,
          )
          .join(' · ')
      : '—'

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-4">
        <Field label={t('au_who')}>
          <select
            value={filters.actor}
            onChange={(e) => set({ actor: e.target.value })}
            className={`${input} cursor-pointer`}
          >
            <option value="">{t('au_anyone')}</option>
            <option value="team">{t('au_team')}</option>
            <option value="rwa">{t('au_rwa')}</option>
            <option value="resident">{t('au_residents')}</option>
            <option value="system">{t('au_system')}</option>
            {(data?.team ?? [])
              .filter((m) => m.name)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label={t('au_action')}>
          <select
            value={filters.action}
            onChange={(e) => set({ action: e.target.value })}
            className={`${input} cursor-pointer`}
          >
            {ACTION_CHOICES.map((a) => (
              <option key={a.value} value={a.value}>
                {t(a.label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('au_target')}>
          <input
            value={typed}
            maxLength={80}
            placeholder={t('au_target_ph')}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && set({ target: typed })}
            className={input}
          />
        </Field>
        <Field label={t('au_when')}>
          <select
            value={filters.when}
            onChange={(e) => set({ when: e.target.value as Filters['when'] })}
            className={`${input} cursor-pointer`}
          >
            {WHEN.map((w) => (
              <option key={w.value} value={w.value}>
                {t(w.label)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {error && <ErrorText>{error}</ErrorText>}
      {!data ? (
        busy === 'load' ? (
          <Spinner />
        ) : null
      ) : (
        <>
          <Card className="overflow-x-auto p-0 md:p-0">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead>
                <tr className="bg-canvas text-caption text-ink-2">
                  <th className="px-4 py-3 font-normal">{t('au_time')}</th>
                  <th className="px-4 py-3 font-normal">{t('au_who')}</th>
                  <th className="px-4 py-3 font-normal">{t('au_action')}</th>
                  <th className="px-4 py-3 font-normal">{t('au_target')}</th>
                  <th className="px-4 py-3 font-normal">{t('au_reason')}</th>
                </tr>
              </thead>
              <tbody className={busy === 'load' ? 'opacity-60' : ''}>
                {data.data.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-body text-ink-2 px-4 py-6">
                      {t('au_empty')}
                    </td>
                  </tr>
                )}
                {data.data.map((e) => {
                  const [label, tone] = action(e)
                  const isOpen = open === e.id
                  return (
                    <Fragment key={e.id}>
                      <tr
                        onClick={() => setOpen(isOpen ? null : e.id)}
                        aria-expanded={isOpen}
                        className={`border-line text-body hover:bg-canvas cursor-pointer border-t transition-colors ${
                          isOpen ? 'bg-brand-subtle/50' : ''
                        }`}
                      >
                        <td className="px-4 py-3 whitespace-nowrap">{time(e.at)}</td>
                        <td className="px-4 py-3">{who(e)}</td>
                        <td className="px-4 py-3">
                          <Chip tone={tone}>{label}</Chip>
                        </td>
                        <td className="px-4 py-3">{target(e)}</td>
                        <td className="px-4 py-3">{reason(e.reason)}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-canvas">
                          <td colSpan={5} className="px-4 py-3">
                            <div className="text-caption text-ink-2 flex flex-col gap-2">
                              <span>
                                IP: {e.ip ?? '—'} · <code>{e.action}</code> ·{' '}
                                {new Date(e.at).toLocaleString(locale)}
                              </span>
                              <div className="grid gap-3 md:grid-cols-2">
                                {(['before', 'after'] as const).map((k) => (
                                  <div key={k} className="flex flex-col gap-1">
                                    <span className="text-label">
                                      {t(k === 'before' ? 'au_before' : 'au_after')}
                                    </span>
                                    <pre className="bg-surface border-line text-ink overflow-x-auto rounded-xl border p-3 text-xs whitespace-pre-wrap">
                                      {e[k] === null || e[k] === undefined
                                        ? '—'
                                        : JSON.stringify(e[k], null, 2)}
                                    </pre>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-caption text-ink-2">
              {fill(t('au_showing'), {
                n: data.data.length.toLocaleString(locale),
                total: data.total.toLocaleString(locale),
              })}
            </p>
            {data.next_cursor && (
              <Button kind="secondary" busy={busy === 'more'} onClick={() => void more()}>
                {t('au_more')}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
