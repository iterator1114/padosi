import { useEffect } from 'react'
import { useI18n } from './i18n'
import { Approvals } from './pages/Approvals'
import { ComingSoon } from './pages/ComingSoon'
import { Dashboard } from './pages/Dashboard'
import { Login } from './pages/Login'
import { Members } from './pages/Members'
import { NotAdmin } from './pages/NotAdmin'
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

  // Signed-out people only see /login; signed-in people never do.
  useEffect(() => {
    if (state.kind === 'signed_out' && path !== '/login') navigate('/login')
    if (state.kind === 'ready' && path === '/login') navigate('/')
  }, [state.kind, path])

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
  if (!state.colonyId) return <NotAdmin />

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
  return <ComingSoon />
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4">{children}</div>
}
