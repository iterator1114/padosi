import { useState, type ReactNode } from 'react'
import bellIcon from './assets/icons/bell-topbar.svg'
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

type NavItem = { path: string; label: Key; icon: string }
const NAV: NavItem[] = [
  { path: '/', label: 'nav_dashboard', icon: homeIcon },
  { path: '/approvals', label: 'nav_approvals', icon: checkIcon },
  { path: '/members', label: 'nav_members', icon: usersIcon },
  { path: '/soon/notices', label: 'nav_notices', icon: noticeIcon },
  { path: '/soon/status', label: 'nav_status', icon: zapIcon },
  { path: '/soon/billing', label: 'nav_billing', icon: billsIcon },
  { path: '/soon/complaints', label: 'nav_complaints', icon: toolIcon },
  { path: '/soon/alerts', label: 'nav_alerts', icon: shieldIcon },
  { path: '/soon/settings', label: 'nav_settings', icon: userIcon },
]

/** Sidebar + top bar around every signed-in page (Figma RWA-03 … RWA-05). */
export function Shell({ path, children }: { path: string; children: ReactNode }) {
  return (
    <div className="flex h-full min-w-[1100px]">
      <Sidebar path={path} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="flex-1 overflow-y-auto px-8 py-7">{children}</main>
      </div>
    </div>
  )
}

function Sidebar({ path }: { path: string }) {
  const { t } = useI18n()
  const { dash } = useColony()
  const pending = dash?.approvals.pending ?? 0
  const active = (p: string) => (p === '/' ? path === '/' : path.startsWith(p))
  return (
    <nav className="bg-brand flex w-[248px] shrink-0 flex-col gap-1 px-4 pt-6 pb-5">
      <div className="flex items-center gap-3 pb-6 pl-2">
        <AppIcon />
        <div className="text-white">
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
          className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-white transition-colors ${active(item.path) ? 'text-body-strong bg-white/16' : 'text-body hover:bg-white/8'}`}
        >
          <Icon src={item.icon} />
          <span className="flex-1">{t(item.label)}</span>
          {item.path === '/approvals' && pending > 0 && (
            <span className="text-caption bg-accent-subtle text-accent-ink rounded-full px-2.5 py-1">
              {pending}
            </span>
          )}
        </a>
      ))}
    </nav>
  )
}

function Topbar() {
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
    <header className="bg-surface border-line flex items-center gap-4 border-b px-8 py-3.5">
      <div className="min-w-0">
        {colonies.length > 1 ? (
          <select
            value={colonyId ?? ''}
            onChange={(e) => setColony(e.target.value)}
            className="text-body-strong text-ink -ml-1 cursor-pointer bg-transparent"
          >
            {colonies.map((c) => (
              <option key={c.neighbourhood_id} value={c.neighbourhood_id}>
                {local(c.colony)}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-body-strong text-ink">{local(home?.colony)}</p>
        )}
        <p className="text-caption text-ink-2">
          {place}
          {dash && ` · ${dash.colony.families} ${t('families')}`}
        </p>
      </div>
      <div className="flex-1" />
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          navigate(`/members${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        }}
        className="bg-canvas border-line text-body text-ink-2 flex h-10 w-[380px] items-center gap-3 rounded-xl border px-3.5"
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
      <Icon src={bellIcon} />
      <div className="relative">
        <button
          onClick={() => setMenu((m) => !m)}
          className="flex cursor-pointer items-center gap-3 text-left"
        >
          <Avatar text={initials(me.name)} size={36} />
          <span className="text-caption">
            <span className="text-label text-ink block">{me.name ?? '—'}</span>
            <span className="text-ink-2 block">{adminRoleLabel(home?.admin_roles[0], lang)}</span>
          </span>
        </button>
        {menu && (
          <div className="bg-surface border-line shadow-card absolute top-12 right-0 z-20 w-44 rounded-xl border p-1">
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
