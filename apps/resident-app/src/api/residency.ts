import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { ApiError, type Api, type Verification, type Profile, type Incoming } from './client'
import type { Route } from '../routes'

// /me omits closed requests. /me/verification retains the most recent
// rejection or expiry and is also the source of truth for available methods.
export function useResidency(
  api: Api | undefined,
  me: Profile | undefined,
  screen: Route,
  update: (id: string, homes: Profile['memberships']) => void,
) {
  const [status, setStatus] = useState<Verification | null>()
  const [requests, setRequests] = useState<Incoming[]>()
  const [error, setError] = useState<unknown>()
  const [attempt, retry] = useState(0)
  const pending = useRef<string | null>(null)
  const owner = me?.id
  const member = me?.memberships.find((m) => m.status === 'pending' || m.status === 'verified')
  const enabled = !!owner && me?.active_mode !== 'worker' && !!me?.roles.includes('resident')
  const visible = enabled && ['04', '07', '08', '09', '10', '14', '21', '23'].includes(screen)
  const reload = () => retry((n) => n + 1)
  useEffect(() => {
    setStatus(undefined)
    setRequests(undefined)
    setError(undefined)
    pending.current = null
  }, [owner])
  useEffect(() => {
    if (member?.status === 'pending') pending.current = member.id
    if (!member) pending.current = null
  }, [member?.id, member?.status])
  useEffect(() => {
    if (!api || !visible || !owner) return
    let active = true,
      revision = 0,
      timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      const version = ++revision
      const current = () => active && version === revision
      try {
        const next = await api.verification().catch((e) => {
          if (e instanceof ApiError && e.code === 'NOT_FOUND') return null
          throw e
        })
        if (!current()) return
        if (next?.status === 'verified' && pending.current === next.membership_id) {
          // Newly granted colony access is carried by a fresh access token.
          await api.refresh()
          if (!current()) return
          pending.current = null
        }
        if (next?.status === 'pending') pending.current = next.membership_id
        const open = next?.status === 'pending' || next?.status === 'verified'
        if (
          (open && (member?.status !== next.status || member?.id !== next.membership_id)) ||
          (!open && member)
        ) {
          const profile = await api.me()
          if (!current()) return
          // An inconsistent response can occur during cancellation or rejoining.
          // Keep the previous view and offer a retry instead of spinning indefinitely.
          const latest = profile.memberships.find((m) => m.status === 'pending' || m.status === 'verified')
          if (
            latest?.id !== (open ? next.membership_id : undefined) ||
            (latest && latest.status !== next?.status)
          ) {
            throw new ApiError('INVALID_STATE_TRANSITION')
          }
          update(owner, profile.memberships)
        }
        setStatus(next)
        setError(undefined)
        if (next?.status === 'verified' || screen === '21') {
          const { items } = await api.incoming()
          if (current()) setRequests(items)
        } else setRequests([])
      } catch (e) {
        if (current()) setError(e)
      }
    }
    const invalidate = () => {
      clearTimeout(timer)
      timer = setTimeout(read, 300)
    }
    void read()
    let stop = api.watch(invalidate)
    const sub = AppState.addEventListener('change', (state) => {
      stop()
      if (state === 'active') {
        stop = api.watch(invalidate)
        invalidate()
      }
    })
    return () => {
      active = false
      clearTimeout(timer)
      stop()
      sub.remove()
    }
  }, [api, owner, visible, screen, attempt, member?.id, member?.status])
  const remember = (value: Verification) => {
    setStatus(value)
    setError(undefined)
    reload()
  }
  return {
    status: member && status?.membership_id !== member.id ? undefined : status,
    requests,
    error,
    reload,
    remember,
  }
}
