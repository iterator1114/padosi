import { useEffect, useState, type ReactNode } from 'react'
import type { NotificationItem } from './api/types'
import { Bell } from './Bell'
import billsIcon from './assets/icons/bills.svg'
import checkIcon from './assets/icons/check-circle-white.svg'
import homeIcon from './assets/icons/home.svg'
import noticeIcon from './assets/icons/notice.svg'
import shieldIcon from './assets/icons/shield.svg'
import toolIcon from './assets/icons/tool.svg'
import userIcon from './assets/icons/user.svg'
import usersIcon from './assets/icons/users.svg'
import zapIcon from './assets/icons/zap.svg'
import { adminRoleLabel, initials, useI18n, type Key } from './i18n'
import { navigate } from './router'
import { useColony, useSession } from './session'
import { AppIcon, Avatar, Icon } from './ui'

/** Where a bell item opens: join requests go to Approvals, a notice to its read report. */
function routeFor(n: NotificationItem) {
  if (n.category === 'rwa') return '/approvals'
  const notice = n.deeplink?.match(/^padosi:\/\/notices\/([0-9a-f-]{36})$/)
  return notice ? `/notices?id=${notice[1]}` : null
}

type NavItem = { path: string; label: Key; icon: string }
const NAV: NavItem[] = [
  { path: '/', label: 'nav_dashboard', icon: homeIcon },
  { path: '/approvals', label: 'nav_approvals', icon: checkIcon },
  { path: '/members', label: 'nav_members', icon: usersIcon },
  { path: '/notices', label: 'nav_notices', icon: noticeIcon },
  { path: '/status', label: 'nav_status', icon: zapIcon },
  { path: '/soon/billing', label: 'nav_billing', icon: billsIcon },
  { path: '/complaints', label: 'nav_complaints', icon: toolIcon },
  { path: '/soon/alerts', label: 'nav_alerts', icon: shieldIcon },
  { path: '/settings', label: 'nav_settings', icon: userIcon },
]

/**
 * Sidebar + top bar around every signed-in page (Figma RWA-03 … RWA-05).
 * Desktop (lg+): full sidebar as in Figma. Tablet (md): icons only. Phone: the sidebar opens from ☰.
 */
export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => setNavOpen(false), [path])
  return (
    <div className="flex h-full">
      <Sidebar path={path} className="hidden md:flex" />
      {navOpen && (
        <div className="bg-scrim fixed inset-0 z-40 md:hidden" onClick={() => setNavOpen(false)}>
          <div className="h-full w-[280px] max-w-[85%]" onClick={(e) => e.stopPropagation()}>
            <Sidebar path={path} drawer className="flex h-full" />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setNavOpen(true)} />
        <main className="flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7">{children}</main>
      </div>
    </div>
  )
}

function Sidebar({ path, drawer = false, className }: { path: string; drawer?: boolean; className: string }) {
  const { t } = useI18n()
  const { dash } = useColony()
  const pending = dash?.approvals.pending ?? 0
  const badge: Record<string, number> = { '/approvals': pending, '/complaints': dash?.complaints?.open ?? 0 }
  const active = (p: string) => (p === '/' ? path === '/' : path.startsWith(p))
  // On a tablet the sidebar shows icons only; the drawer on a phone always shows the labels.
  const compactHide = drawer ? '' : 'md:max-lg:sr-only'
  return (
    <nav
      className={`bg-brand shrink-0 flex-col gap-1 overflow-y-auto px-4 pt-6 pb-5 ${drawer ? 'w-full' : 'w-[76px] max-lg:px-3 lg:w-[248px]'} ${className}`}
    >
      <div className={`flex items-center gap-3 pb-6 ${drawer ? 'pl-2' : 'max-lg:justify-center lg:pl-2'}`}>
        <AppIcon />
        <div className={`text-white ${compactHide}`}>
          <p className="text-h2">Padosi</p>
          <p className="text-caption">{t('brand_sub')}</p>
        </div>
      </div>
      {NAV.map((item) => (
        <a
          key={item.path}
          href={item.path}
          onClick={(e) => {
            e.preventDefault()
            navigate(item.path)
          }}
          aria-current={active(item.path) ? 'page' : undefined}
          title={t(item.label)}
          className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-white transition-colors ${drawer ? '' : 'max-lg:justify-center'} ${active(item.path) ? 'text-body-strong bg-white/16' : 'text-body hover:bg-white/8'}`}
        >
          <Icon src={item.icon} />
          <span className={`flex-1 ${compactHide}`}>{t(item.label)}</span>
          {(badge[item.path] ?? 0) > 0 && (
            <>
              <span
                className={`text-caption bg-accent-subtle text-accent-ink rounded-full px-2.5 py-1 ${drawer ? '' : 'md:max-lg:hidden'}`}
              >
                {badge[item.path]}
              </span>
              {!drawer && (
                <span className="bg-accent absolute top-2 right-2 hidden size-2 rounded-full md:max-lg:block" />
              )}
            </>
          )}
        </a>
      ))}
    </nav>
  )
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { t, lang, setLang, local } = useI18n()
  const { state, setColony, logout } = useSession()
  const { dash } = useColony()
  const [menu, setMenu] = useState(false)
  const [q, setQ] = useState('')
  if (state.kind !== 'ready') return null
  const { me, colonies, colonyId } = state
  const home = colonies.find((c) => c.neighbourhood_id === colonyId)
  const place = [local(home?.area), local(home?.city)].filter(Boolean).join(', ')

  return (
    <header className="bg-surface border-line flex items-center gap-3 border-b px-4 py-3 md:gap-4 md:px-8 md:py-3.5">
      <button
        onClick={onMenu}
        aria-label={t('menu')}
        className="text-h2 text-ink -ml-1 cursor-pointer px-1 leading-none md:hidden"
      >
        ☰
      </button>
      <div className="min-w-0 flex-1 lg:flex-none">
        {colonies.length > 1 ? (
          <select
            value={colonyId ?? ''}
            onChange={(e) => setColony(e.target.value)}
            className="text-body-strong text-ink -ml-1 max-w-full cursor-pointer truncate bg-transparent"
          >
            {colonies.map((c) => (
              <option key={c.neighbourhood_id} value={c.neighbourhood_id}>
                {local(c.colony)}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-body-strong text-ink truncate">{local(home?.colony)}</p>
        )}
        <p className="text-caption text-ink-2 truncate max-sm:hidden">
          {place}
          {dash && ` · ${dash.colony.families} ${t('families')}`}
        </p>
      </div>
      <div className="hidden flex-1 lg:block" />
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          navigate(`/members${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        }}
        className="bg-canvas border-line text-body text-ink-2 hidden h-10 w-[240px] items-center gap-3 rounded-xl border px-3.5 md:flex xl:w-[380px]"
      >
        <span aria-hidden>⌕</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('search_all')}
          className="text-ink placeholder:text-ink-2 min-w-0 flex-1 bg-transparent outline-none"
        />
      </form>
      <div className="bg-muted flex items-center rounded-full p-1">
        {(['en', 'hi'] as const).map((l) => (
          <button
            key={l}
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            className={`text-label cursor-pointer rounded-full px-3 py-1 ${lang === l ? 'bg-surface text-ink' : 'text-ink-2'}`}
          >
            {l === 'en' ? 'EN' : 'हि'}
          </button>
        ))}
      </div>
      <Bell routeFor={routeFor} />
      <div className="relative">
        <button
          onClick={() => setMenu((m) => !m)}
          className="flex cursor-pointer items-center gap-3 text-left"
        >
          <Avatar text={initials(me.name)} size={36} />
          <span className="text-caption max-lg:hidden">
            <span className="text-label text-ink block">{me.name ?? '—'}</span>
            <span className="text-ink-2 block">{adminRoleLabel(home?.admin_roles[0], lang)}</span>
          </span>
        </button>
        {menu && (
          <div className="bg-surface border-line shadow-card absolute top-12 right-0 z-20 w-56 rounded-xl border p-1">
            {me.is_staff && (
              <a
                href="/ops"
                onClick={(e) => {
                  e.preventDefault()
                  navigate('/ops')
                }}
                className="text-label text-ink hover:bg-canvas block rounded-lg px-3 py-2"
              >
                {t('ops_console_link')} →
              </a>
            )}
            <button
              onClick={() => void logout()}
              className="text-label text-danger hover:bg-danger-subtle w-full cursor-pointer rounded-lg px-3 py-2 text-left"
            >
              {t('log_out')}
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
