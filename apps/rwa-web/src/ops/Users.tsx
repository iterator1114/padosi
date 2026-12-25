import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api/client'
import type { OpsHome, OpsUser, OpsUserItem, Revealed, RevealReason } from '../api/types'
import { DecideMessage } from '../decide'
import { adminRoleLabel, fill, initials, roleLabel, useI18n, type Key } from '../i18n'
import { setQuery, useLocation } from '../router'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

const REASONS: { value: RevealReason; label: Key }[] = [
  { value: 'police', label: 'usr_reason_police' },
  { value: 'callback', label: 'usr_reason_callback' },
  { value: 'safety', label: 'usr_reason_safety' },
]
const SUSPEND: { value: '1' | '7' | '30' | 'ban'; label: Key }[] = [
  { value: '1', label: 'usr_suspend_1' },
  { value: '7', label: 'usr_suspend_7' },
  { value: '30', label: 'usr_suspend_30' },
  { value: 'ban', label: 'usr_ban' },
]
const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

type Panel = 'reveal' | 'suspend' | 'restore' | null

/**
 * /ops/users: Figma CON-10 User lookup. Phone numbers stay masked; revealing one needs a reason and
 * is logged. Account actions: log out all devices, suspend / ban, restore.
 */
export function UsersPage({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, lang } = useI18n()
  const { query } = useLocation()
  const q = query.get('q') ?? ''
  const openId = query.get('id')
  const [text, setText] = useState(q)
  const [items, setItems] = useState<OpsUserItem[] | null>(null)
  const [user, setUser] = useState<OpsUser | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return err(code)
    },
    [onForbidden, err],
  )

  useEffect(() => setText(q), [q])

  useEffect(() => {
    if (q.trim().length < 2) {
      setItems(null)
      return
    }
    let live = true
    setBusy(true)
    setError(null)
    api<{ items: OpsUserItem[] }>('GET', `/admin/users?q=${encodeURIComponent(q.trim())}`)
      .then((r) => {
        if (!live) return
        setItems(r.items)
        if (r.items.length === 1 && !openId) setQuery({ id: r.items[0]!.id })
      })
      .catch((e) => live && setError(fail(e)))
      .finally(() => live && setBusy(false))
    return () => {
      live = false
    }
  }, [q, openId, fail])

  useEffect(() => {
    if (!openId) {
      setUser(null)
      return
    }
    let live = true
    api<OpsUser>('GET', `/admin/users/${openId}`)
      .then((u) => live && setUser(u))
      .catch((e) => live && setError(fail(e)))
    return () => {
      live = false
    }
  }, [openId, fail])

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('usr_title')}</h1>
        <p className="text-body text-ink-2">{t('usr_sub')}</p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          setQuery({ q: text.trim() || null, id: null })
        }}
        className="bg-surface border-brand flex items-center gap-2.5 rounded-xl border-2 px-4 py-3"
      >
        <span aria-hidden className="text-body text-ink-2">
          ⌕
        </span>
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('usr_search')}
          aria-label={t('usr_search')}
          className="text-body text-ink placeholder:text-ink-2 min-w-0 flex-1 bg-transparent outline-none"
        />
        {busy ? (
          <Spinner />
        ) : (
          items && (
            <span className="text-caption text-ink-2 shrink-0">
              {items.length === 1 ? t('usr_one_match') : fill(t('usr_matches'), { x: items.length })}
            </span>
          )
        )}
      </form>

      {error && <ErrorText>{error}</ErrorText>}

      {items && items.length === 0 && <p className="text-body text-ink-2">{t('usr_none')}</p>}

      {items && items.length > 1 && !openId && (
        <Card className="flex flex-col p-0">
          {items.map((u) => (
            <button
              key={u.id}
              onClick={() => setQuery({ id: u.id })}
              className="border-line hover:bg-canvas flex cursor-pointer items-center gap-3 border-b px-5 py-3 text-left last:border-b-0"
            >
              <Avatar text={initials(u.name)} size={40} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body-strong truncate">{u.name ?? t('usr_no_name')}</span>
                <span className="text-caption text-ink-2 truncate">
                  {u.phone_masked} · {u.short_id}
                  {u.home ? ` · ${homeLine(u.home)}` : ''}
                </span>
              </span>
              <StatusChip status={u.status} />
            </button>
          ))}
        </Card>
      )}

      {openId && !user && !error && <Spinner />}
      {user && (
        <>
          {items && items.length > 1 && (
            <button
              onClick={() => setQuery({ id: null })}
              className="text-label text-brand-ink cursor-pointer self-start"
            >
              ← {fill(t('usr_back'), { x: items.length })}
            </button>
          )}
          <UserCard key={user.id} user={user} onChange={setUser} fail={fail} />
        </>
      )}
    </div>
  )

  function homeLine(h: OpsHome) {
    return [h.unit_label, roleLabel(h.role, lang)].filter(Boolean).join(' · ')
  }
}

function UserCard({
  user,
  onChange,
  fail,
}: {
  user: OpsUser
  onChange: (u: OpsUser) => void
  fail: (e: unknown) => string
}) {
  const { t, lang, local, locale } = useI18n()
  const [panel, setPanel] = useState<Panel>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<{ phone: string; until: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [reason, setReason] = useState<RevealReason>('callback')
  const [note, setNote] = useState('')
  const [length, setLength] = useState<(typeof SUSPEND)[number]['value']>('7')
  const [why, setWhy] = useState('')

  useEffect(() => {
    if (!revealed) return
    const id = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= revealed.until) setRevealed(null)
    }, 1000)
    return () => clearInterval(id)
  }, [revealed])

  async function run<T>(key: string, fn: () => Promise<T>, ok: (r: T) => string | null) {
    setBusy(key)
    setMessage(null)
    try {
      const r = await fn()
      const text = ok(r)
      if (text) setMessage({ ok: true, text })
      return r
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(null)
    }
  }

  const homes = user.homes.length
    ? user.homes
        .map((h) =>
          [
            local(h.colony.name),
            [h.block ? local(h.block) : null, h.unit_label].filter(Boolean).join(' '),
            roleLabel(h.role, lang),
            ...h.admin_roles.map((r) => adminRoleLabel(r, lang)),
            h.status === 'pending' ? t('usr_pending') : null,
          ]
            .filter(Boolean)
            .join(' · '),
        )
        .join('\n')
    : t('usr_no_colony')
  const roles = user.roles.length
    ? user.roles.map((r) => t(r === 'worker' ? 'usr_role_worker' : 'usr_role_resident')).join(', ') +
      (user.roles.includes('worker') ? '' : ` (${t('usr_worker_off')})`)
    : '—'
  const d = user.devices.items[0]
  const devices =
    user.devices.active === 0
      ? t('usr_no_devices')
      : [
          fill(t('usr_devices_active'), { x: user.devices.active }),
          d && [platformName(d.platform), d.model].filter(Boolean).join(' '),
        ]
          .filter(Boolean)
          .join(' · ')
  const joined = new Date(user.joined_at).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const language = user.locale.startsWith('hi') ? t('usr_lang_hi') : t('usr_lang_en')
  const stopped = user.status !== 'active'
  const until = user.restricted_until
    ? new Date(user.restricted_until).toLocaleString(locale, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null

  return (
    <div className="flex flex-col gap-4">
      <DecideMessage message={message} />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card className="flex flex-col gap-3.5 md:p-6">
          <div className="flex items-start gap-3">
            <Avatar text={initials(user.name)} size={64} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="text-h2">{user.name ?? t('usr_no_name')}</h2>
              <p className="text-caption text-ink-2">
                {fill(t('usr_id_line'), { id: user.short_id, date: joined, lang: language })}
              </p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {user.roles.includes('resident') && <Chip tone="brand">{t('usr_role_resident')}</Chip>}
                {user.roles.includes('worker') && <Chip tone="brand">{t('usr_role_worker')}</Chip>}
                {user.homes.some((h) => h.status === 'verified') && (
                  <Chip tone="success">{t('usr_verified')}</Chip>
                )}
                {user.is_staff && <Chip tone="accent">{t('ops_brand_sub')}</Chip>}
                {stopped && <StatusChip status={user.status} />}
              </div>
            </div>
          </div>

          <dl className="flex flex-col">
            <Row label={t('usr_phone')}>
              {revealed ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="select-all">
                    {revealed.phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}
                  </span>
                  <span className="text-caption text-ink-2">
                    {fill(t('usr_hides_in'), { x: Math.max(0, Math.ceil((revealed.until - now) / 1000)) })}
                  </span>
                </span>
              ) : (
                user.phone_masked
              )}
            </Row>
            <Row label={t('usr_colony')}>
              <span className="whitespace-pre-line">{homes}</span>
            </Row>
            <Row label={t('usr_roles')}>{roles}</Row>
            <Row label={t('usr_devices')}>{devices}</Row>
            <Row label={t('usr_reports')}>{user.reports_against}</Row>
            {stopped && (
              <Row label={t('usr_status')}>
                <span className="text-danger">
                  {user.status === 'banned'
                    ? t('usr_banned')
                    : fill(t('usr_suspended_until'), { x: until ?? '' })}
                  {user.restricted_reason ? ` · ${user.restricted_reason}` : ''}
                </span>
              </Row>
            )}
          </dl>

          <div className="bg-accent-subtle flex items-center gap-2.5 rounded-xl px-4 py-3">
            <ShieldIcon />
            <p className="text-body flex-1">{t('usr_reveal_row')}</p>
            <Button
              kind="secondary"
              disabled={Boolean(revealed) || user.reveals_left_today === 0}
              title={user.reveals_left_today === 0 ? t('usr_reveal_limit') : undefined}
              onClick={() => setPanel('reveal')}
            >
              {t('usr_reveal_btn')}
            </Button>
          </div>
        </Card>

        <div className="flex flex-col gap-4">
          {panel === 'reveal' && (
            <Dialog title={t('usr_why')}>
              <div role="radiogroup" className="flex flex-col gap-2.5">
                {REASONS.map((r) => (
                  <Radio key={r.value} checked={reason === r.value} onPick={() => setReason(r.value)}>
                    {t(r.label)}
                  </Radio>
                ))}
              </div>
              <label className="flex flex-col gap-2">
                <span className="text-caption text-ink-2">{t('usr_note')}</span>
                <input
                  value={note}
                  maxLength={300}
                  placeholder="#S-1182"
                  onChange={(e) => setNote(e.target.value)}
                  className={input}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button kind="secondary" onClick={() => setPanel(null)}>
                  {t('cancel')}
                </Button>
                <Button
                  busy={busy === 'reveal'}
                  disabled={note.trim().length < 3}
                  onClick={() =>
                    void run(
                      'reveal',
                      () =>
                        api<Revealed>('POST', `/admin/users/${user.id}/reveal-phone`, {
                          reason,
                          note: note.trim(),
                        }),
                      (r) => {
                        setRevealed({ phone: r.phone, until: Date.now() + r.visible_for_s * 1000 })
                        setNow(Date.now())
                        onChange({ ...user, reveals_left_today: r.reveals_left_today })
                        setPanel(null)
                        setNote('')
                        return null
                      },
                    )
                  }
                >
                  {t('usr_reveal_60')}
                </Button>
              </div>
              <p className="text-caption text-ink-2">
                {t('usr_reveal_logged')} {fill(t('usr_reveals_left'), { x: user.reveals_left_today })}
              </p>
            </Dialog>
          )}

          {(panel === 'suspend' || panel === 'restore') && (
            <Dialog
              title={t(panel === 'suspend' ? 'usr_suspend_title' : 'usr_restore_title')}
              danger={panel === 'suspend'}
            >
              {panel === 'suspend' && (
                <div role="radiogroup" className="flex flex-col gap-2.5">
                  {SUSPEND.map((s) => (
                    <Radio key={s.value} checked={length === s.value} onPick={() => setLength(s.value)}>
                      {t(s.label)}
                    </Radio>
                  ))}
                </div>
              )}
              <label className="flex flex-col gap-2">
                <span className="text-caption text-ink-2">{t('usr_reason')}</span>
                <input
                  value={why}
                  maxLength={300}
                  onChange={(e) => setWhy(e.target.value)}
                  placeholder={t(panel === 'suspend' ? 'usr_reason_hint' : 'usr_restore_hint')}
                  className={input}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button kind="secondary" onClick={() => setPanel(null)}>
                  {t('cancel')}
                </Button>
                <Button
                  kind={panel === 'suspend' ? 'danger-fill' : 'primary'}
                  busy={busy === panel}
                  disabled={why.trim().length < 3}
                  onClick={() =>
                    void run(
                      panel,
                      () =>
                        panel === 'suspend'
                          ? api<OpsUser>('POST', `/admin/users/${user.id}/suspend`, {
                              action: length === 'ban' ? 'ban' : 'suspend',
                              ...(length === 'ban' ? {} : { days: Number(length) }),
                              reason: why.trim(),
                            })
                          : api<OpsUser>('POST', `/admin/users/${user.id}/restore`, { reason: why.trim() }),
                      (u) => {
                        onChange(u)
                        setPanel(null)
                        setWhy('')
                        return t(
                          panel === 'restore'
                            ? 'usr_restored'
                            : u.status === 'banned'
                              ? 'usr_done_ban'
                              : 'usr_done_suspend',
                        )
                      },
                    )
                  }
                >
                  {t(
                    panel === 'suspend'
                      ? length === 'ban'
                        ? 'usr_ban_btn'
                        : 'usr_suspend_btn'
                      : 'usr_restore_btn',
                  )}
                </Button>
              </div>
              {panel === 'suspend' && <p className="text-caption text-ink-2">{t('usr_suspend_note')}</p>}
            </Dialog>
          )}

          <Card className="flex flex-col gap-2.5">
            <h2 className="text-h2">{t('usr_actions')}</h2>
            {user.is_staff ? (
              <p className="text-caption text-ink-2">{t('usr_staff_note')}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  kind="secondary"
                  busy={busy === 'logout'}
                  disabled={user.devices.active === 0}
                  onClick={() => {
                    if (!confirm(t('usr_logout_confirm'))) return
                    void run(
                      'logout',
                      () => api<{ ended: number }>('POST', `/admin/users/${user.id}/logout-all`),
                      (r) => {
                        onChange({ ...user, devices: { active: 0, items: [] } })
                        return fill(t('usr_logged_out'), { x: r.ended })
                      },
                    )
                  }}
                >
                  {t('usr_logout_all')}
                </Button>
                {stopped ? (
                  <Button kind="primary" onClick={() => setPanel('restore')}>
                    {t('usr_restore_btn')}
                  </Button>
                ) : (
                  <Button kind="danger-fill" onClick={() => setPanel('suspend')}>
                    {t('usr_suspend')}
                  </Button>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-line flex gap-2 border-b py-2.5 max-sm:flex-col sm:items-start">
      <dt className="text-body text-ink-2 w-[170px] shrink-0">{label}</dt>
      <dd className="text-body-strong text-ink min-w-0 flex-1">{children}</dd>
    </div>
  )
}

function Dialog({ title, danger, children }: { title: string; danger?: boolean; children: ReactNode }) {
  return (
    <section
      className={`bg-surface shadow-card flex flex-col gap-3 rounded-[18px] border-2 p-5 ${danger ? 'border-danger-strong' : 'border-accent'}`}
    >
      <h2 className="text-h2">{title}</h2>
      {children}
    </section>
  )
}

function Radio({ checked, onPick, children }: { checked: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onPick}
      className="text-body text-ink flex cursor-pointer items-center gap-2.5 text-left"
    >
      <span
        aria-hidden
        className={`size-[18px] shrink-0 rounded-full ${checked ? 'border-brand border-[5px]' : 'border-line-strong border-[1.5px]'}`}
      />
      {children}
    </button>
  )
}

function StatusChip({ status }: { status: OpsUser['status'] }) {
  const { t } = useI18n()
  if (status === 'active') return null
  return <Chip tone="danger">{t(status === 'banned' ? 'usr_chip_banned' : 'usr_chip_suspended')}</Chip>
}

function ShieldIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden
      className="text-accent-ink shrink-0"
    >
      <path
        d="M16.67 10.83c0 4.17-2.92 6.25-6.39 7.46a.83.83 0 0 1-.56-.01C6.25 17.08 3.33 15 3.33 10.83V5a.83.83 0 0 1 .84-.83c1.66 0 3.75-1 5.2-2.27a.97.97 0 0 1 1.26 0c1.46 1.27 3.54 2.27 5.2 2.27a.83.83 0 0 1 .84.83v5.83Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function platformName(p: 'android' | 'ios' | 'web') {
  return p === 'android' ? 'Android' : p === 'ios' ? 'iPhone' : 'Web'
}
