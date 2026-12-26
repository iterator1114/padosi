import { useEffect, useState, type ReactNode } from 'react'
import { Bell } from '../Bell'
import { API_BASE } from '../api/client'
import billsIcon from '../assets/icons/bills.svg'
import checkIcon from '../assets/icons/check-circle-white.svg'
import homeIcon from '../assets/icons/home.svg'
import pinIcon from '../assets/icons/map-pin.svg'
import noticeIcon from '../assets/icons/notice.svg'
import shieldIcon from '../assets/icons/shield.svg'
import toolIcon from '../assets/icons/tool.svg'
import userIcon from '../assets/icons/user.svg'
import usersIcon from '../assets/icons/users.svg'
import zapIcon from '../assets/icons/zap.svg'
import { initials, useI18n, type Key } from '../i18n'
import { navigate } from '../router'
import { useSession } from '../session'
import { AppIcon, Avatar, Icon } from '../ui'
import { OPS_COLONIES } from './colonies/paths'
import { SessionLeft } from './Mfa'

/** Pages with a backend have a path; the rest show as "Coming soon" (Figma CON-01 … CON-16). */
export const OPS_VERIFICATION = '/ops'
export const OPS_CLAIMS = '/ops/rwa-claims'
export const OPS_LEGAL = '/ops/legal'
export const OPS_SYSTEM = '/ops/system'
export const OPS_USERS = '/ops/users'
export const OPS_PILOT = '/ops/pilot'
const NAV: { label: Key; icon: string; path?: string }[] = [
  { label: 'ops_nav_pilot', icon: homeIcon, path: OPS_PILOT },
  { label: 'ops_nav_colonies', icon: pinIcon, path: OPS_COLONIES },
  { label: 'ops_nav_verification', icon: checkIcon, path: OPS_VERIFICATION },
  { label: 'ops_nav_rwa_claims', icon: shieldIcon, path: OPS_CLAIMS },
  { label: 'ops_nav_kyc', icon: toolIcon },
  { label: 'ops_nav_moderation', icon: shieldIcon },
  { label: 'ops_nav_alerts', icon: zapIcon },
  { label: 'ops_nav_users', icon: usersIcon, path: OPS_USERS },
  { label: 'ops_nav_support', icon: noticeIcon },
  { label: 'ops_nav_plans', icon: billsIcon },
  { label: 'ops_nav_legal', icon: noticeIcon, path: OPS_LEGAL },
  { label: 'ops_nav_system', icon: userIcon, path: OPS_SYSTEM },
]

const isProduction = !/localhost|127\.0\.0\.1|-dev\b|\.dev\b|staging/.test(API_BASE)

/**
 * Padosi team console frame: dark sidebar + top bar (Figma CON-05).
 * Desktop (lg+): full sidebar. Tablet (md): icons only. Phone: the sidebar opens from ☰.
 */
export function OpsShell({
  path,
  counts,
  children,
}: {
  path: string
  /** Waiting items per nav path (the badge). */
  counts: Record<string, number | null>
  children: ReactNode
}) {
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false)
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [])
  return (
    <div className="flex h-full">
      <Sidebar path={path} counts={counts} className="hidden md:flex" />
      {navOpen && (
        <div className="bg-scrim fixed inset-0 z-40 md:hidden" onClick={() => setNavOpen(false)}>
          <div className="h-full w-[280px] max-w-[85%]" onClick={(e) => e.stopPropagation()}>
            <Sidebar
              path={path}
              counts={counts}
              drawer
              className="flex h-full"
              onPick={() => setNavOpen(false)}
            />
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

function Sidebar({
  path,
  counts,
  drawer = false,
  className,
  onPick,
}: {
  path: string
  counts: Record<string, number | null>
  drawer?: boolean
  className: string
  onPick?: () => void
}) {
  const { t } = useI18n()
  const compactHide = drawer ? '' : 'md:max-lg:sr-only'
  return (
    <nav
      className={`bg-ink shrink-0 flex-col gap-1 overflow-y-auto px-4 pt-6 pb-5 ${drawer ? 'w-full' : 'w-[76px] max-lg:px-3 lg:w-[248px]'} ${className}`}
    >
      <div className={`flex items-center gap-3 pb-6 ${drawer ? 'pl-2' : 'max-lg:justify-center lg:pl-2'}`}>
        <AppIcon />
        <div className={`text-white ${compactHide}`}>
          <p className="text-h2">{t('ops_brand')}</p>
          <p className="text-caption">{t('ops_brand_sub')}</p>
        </div>
      </div>
      {NAV.map((item) => {
        const label = t(item.label)
        const row = `relative flex items-center gap-3 rounded-xl px-3 py-2 text-white ${drawer ? '' : 'max-lg:justify-center'}`
        if (!item.path) {
          return (
            <span
              key={item.label}
              aria-disabled="true"
              title={`${label} · ${t('ops_soon')}`}
              className={`${row} text-body cursor-not-allowed opacity-45`}
            >
              <Icon src={item.icon} />
              <span className={`flex-1 ${compactHide}`}>{label}</span>
            </span>
          )
        }
        const current = item.path === path
        const count = counts[item.path] ?? null
        return (
          <a
            key={item.label}
            href={item.path}
            aria-current={current ? 'page' : undefined}
            title={label}
            onClick={(e) => {
              e.preventDefault()
              navigate(item.path!)
              onPick?.()
            }}
            className={`${row} text-body-strong ${current ? 'bg-white/16' : 'hover:bg-white/8'}`}
          >
            <Icon src={item.icon} />
            <span className={`flex-1 ${compactHide}`}>{label}</span>
            {count !== null && count > 0 && (
              <>
                <span
                  className={`text-caption bg-accent-subtle text-accent-ink rounded-full px-2.5 py-1 ${drawer ? '' : 'md:max-lg:hidden'}`}
                >
                  {count}
                </span>
                {!drawer && (
                  <span className="bg-accent absolute top-2 right-2 hidden size-2 rounded-full md:max-lg:block" />
                )}
              </>
            )}
          </a>
        )
      })}
      <div
        className={`mt-auto flex flex-col gap-1 rounded-[14px] bg-white/8 p-3.5 text-white ${drawer ? '' : 'md:max-lg:hidden'}`}
      >
        <p className="text-caption opacity-75">{t('mfa_on')}</p>
        <p className="text-label">
          <SessionLeft />
        </p>
      </div>
    </nav>
  )
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { t, lang, setLang } = useI18n()
  const { state, logout } = useSession()
  const [menu, setMenu] = useState(false)
  if (state.kind !== 'ready') return null
  const { me } = state

  return (
    <header className="bg-surface border-line flex items-center gap-3 border-b px-4 py-3 md:gap-4 md:px-8 md:py-3.5">
      <button
        onClick={onMenu}
        aria-label={t('menu')}
        className="text-h2 text-ink -ml-1 cursor-pointer px-1 leading-none md:hidden"
      >
        ☰
      </button>
      <span
        className={`text-caption shrink-0 rounded-full px-2.5 py-1 ${isProduction ? 'bg-danger-subtle text-danger' : 'bg-accent-subtle text-accent-ink'}`}
      >
        ● {t(isProduction ? 'ops_env_production' : 'ops_env_dev')}
      </span>
      {/* One queue for every colony; a colony filter comes with the Colonies page. */}
      <p className="text-body-strong text-ink min-w-0 flex-1 truncate lg:flex-none">
        {t('ops_all_colonies')}
      </p>
      <div className="hidden flex-1 lg:block" />
      {/* Finds users for now (CON-10); colonies come with the Colonies page. */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const q = new FormData(e.currentTarget).get('q')?.toString().trim()
          if (q) navigate(`${OPS_USERS}?q=${encodeURIComponent(q)}`)
        }}
        className="bg-canvas border-line text-body text-ink-2 focus-within:border-brand hidden h-10 w-[240px] items-center gap-3 rounded-xl border px-3.5 md:flex xl:w-[380px]"
      >
        <span aria-hidden>⌕</span>
        <input
          name="q"
          placeholder={t('ops_search_users')}
          aria-label={t('ops_search_users')}
          className="placeholder:text-ink-2 text-ink min-w-0 flex-1 bg-transparent outline-none"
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
      <Bell routeFor={() => null} />
      <div className="relative">
        <button
          onClick={() => setMenu((m) => !m)}
          className="flex cursor-pointer items-center gap-3 text-left"
        >
          <Avatar text={initials(me.name)} size={36} />
          <span className="text-caption max-lg:hidden">
            <span className="text-label text-ink block">{me.name ?? '—'}</span>
            <span className="text-ink-2 block">{t('ops_brand_sub')}</span>
          </span>
        </button>
        {menu && (
          <div className="bg-surface border-line shadow-card absolute top-12 right-0 z-20 w-56 rounded-xl border p-1">
            {state.colonyId && (
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault()
                  navigate('/')
                }}
                className="text-label text-ink hover:bg-canvas block rounded-lg px-3 py-2"
              >
                {t('rwa_dashboard_link')} →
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
