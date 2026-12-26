import { useEffect } from 'react'
import { useI18n } from './i18n'
import { Approvals } from './pages/Approvals'
import { Claim } from './pages/Claim'
import { ComplaintDetailPage } from './pages/ComplaintDetail'
import { Complaints } from './pages/Complaints'
import { ComingSoon } from './pages/ComingSoon'
import { Dashboard } from './pages/Dashboard'
import { Login } from './pages/Login'
import { Members } from './pages/Members'
import { NoticeCompose } from './pages/NoticeCompose'
import { Notices } from './pages/Notices'
import { Settings } from './pages/Settings'
import { Status } from './pages/Status'
import { NotStaff, OpsApp } from './ops/OpsApp'
import { navigate, useLocation } from './router'
import { ColonyProvider, useSession } from './session'
import { Shell } from './Shell'
import { Button, Spinner } from './ui'

export function App() {
  const { state, load } = useSession()
  const { t, err, lang } = useI18n()
  const { path } = useLocation()

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const ops = path === '/ops' || path.startsWith('/ops/')

  // Signed-out people only see /login (the console keeps its own address); signed-in people never do.
  useEffect(() => {
    if (state.kind === 'signed_out' && path !== '/login' && !ops) navigate('/login')
    if (state.kind === 'ready' && path === '/login') navigate('/')
    // On the Padosi team but not an RWA admin: the console is their home.
    if (state.kind === 'ready' && !state.colonyId && state.me.is_staff && !ops) navigate('/ops')
  }, [state, path, ops])

  if (state.kind === 'loading')
    return (
      <Centered>
        <Spinner />
      </Centered>
    )
  if (state.kind === 'signed_out') return <Login />
  if (state.kind === 'error') {
    return (
      <Centered>
        <p className="text-body text-ink-2">{err(state.code)}</p>
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </Centered>
    )
  }
  // The Padosi team console does not need an RWA colony. Others never see its frame, even for a moment.
  if (ops) return state.me.is_staff ? <OpsApp /> : <NotStaff />
  if (!state.colonyId)
    return state.me.is_staff ? (
      // On its way to /ops (effect above): no claim page in between.
      <Centered>
        <Spinner />
      </Centered>
    ) : (
      <Claim />
    )

  return (
    <ColonyProvider key={state.colonyId} colonyId={state.colonyId}>
      <Shell path={path}>
        <Page path={path} />
      </Shell>
    </ColonyProvider>
  )
}

function Page({ path }: { path: string }) {
  if (path === '/') return <Dashboard />
  if (path === '/approvals') return <Approvals />
  if (path === '/members') return <Members />
  if (path === '/notices') return <Notices />
  if (path === '/status') return <Status />
  if (path === '/complaints') return <Complaints />
  const complaint = /^\/complaints\/([0-9a-f-]{36})$/.exec(path)
  if (complaint) return <ComplaintDetailPage key={complaint[1]} id={complaint[1]!} />
  if (path === '/settings') return <Settings />
  if (path === '/notices/new') return <NoticeCompose key="new" />
  const draft = /^\/notices\/([0-9a-f-]{36})\/edit$/.exec(path)
  if (draft) return <NoticeCompose key={draft[1]} draftId={draft[1]} />
  return <ComingSoon />
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4">{children}</div>
}
