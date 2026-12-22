import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, auth, hasSession, whenSignedOut } from './api/client'
import type { Dashboard, Me, Membership } from './api/types'

type State =
  | { kind: 'loading' }
  | { kind: 'signed_out' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; me: Me; colonies: Membership[]; colonyId: string | null }

type Session = {
  state: State
  /** After OTP login, or to pick up a new admin role. */
  load: () => Promise<void>
  setColony: (id: string) => void
  logout: () => Promise<void>
}

const COLONY_KEY = 'padosi.rwa.colony'
const Ctx = createContext<Session>(null!)
export const useSession = () => useContext(Ctx)

/** Colonies where this user is a verified RWA admin (GET /v1/me → memberships with admin_roles). */
const adminHomes = (me: Me) =>
  me.memberships.filter((m) => m.status === 'verified' && m.admin_roles.length > 0)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(() =>
    hasSession() ? { kind: 'loading' } : { kind: 'signed_out' },
  )

  const load = useCallback(async () => {
    try {
      const me = await api<Me>('GET', '/me')
      const colonies = adminHomes(me)
      const saved = localStorage.getItem(COLONY_KEY)
      const colonyId =
        colonies.find((c) => c.neighbourhood_id === saved)?.neighbourhood_id ??
        colonies[0]?.neighbourhood_id ??
        null
      setState({ kind: 'ready', me, colonies, colonyId })
    } catch (e) {
      // Signed out already (token rejected), or the server could not be reached: show a retry.
      setState(
        hasSession()
          ? { kind: 'error', code: (e as { code?: string }).code ?? 'SERVER' }
          : { kind: 'signed_out' },
      )
    }
  }, [])

  useEffect(() => {
    whenSignedOut(() => setState({ kind: 'signed_out' }))
    if (hasSession()) void load()
  }, [load])

  const value: Session = {
    state,
    load,
    setColony(id) {
      localStorage.setItem(COLONY_KEY, id)
      setState((s) => (s.kind === 'ready' ? { ...s, colonyId: id } : s))
    },
    logout: () => auth.logout(),
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** The open colony's dashboard data, shared by the header, the sidebar badge and the Dashboard page. */
type ColonyData = {
  colonyId: string
  dash: Dashboard | null
  error: string | null
  reload: () => Promise<void>
}
const ColonyCtx = createContext<ColonyData>(null!)
export const useColony = () => useContext(ColonyCtx)

export function ColonyProvider({ colonyId, children }: { colonyId: string; children: ReactNode }) {
  const [dash, setDash] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async () => {
    try {
      setDash(await api<Dashboard>('GET', `/neighbourhoods/${colonyId}/dashboard`))
      setError(null)
    } catch (e) {
      setError((e as { code?: string }).code ?? 'SERVER')
    }
  }, [colonyId])

  useEffect(() => {
    setDash(null)
    void reload()
    // The Swagger note says: refresh every minute or two while the dashboard stays open.
    const timer = setInterval(() => void reload(), 90_000)
    return () => clearInterval(timer)
  }, [reload])

  return <ColonyCtx.Provider value={{ colonyId, dash, error, reload }}>{children}</ColonyCtx.Provider>
}
