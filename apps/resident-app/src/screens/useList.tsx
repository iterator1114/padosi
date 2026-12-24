import { useEffect, useState } from 'react'
import { ActivityIndicator } from 'react-native'
import { Card, Txt, Link, c } from '../ui'
import { explain } from '../api/session'
export function useList<T>(load: () => Promise<{ items: T[] }>, key: string, delay = 0) {
  const [state, set] = useState<{ key: string; items?: T[]; error?: string }>({ key: '' })
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!key) return
    let active = true
    set({ key })
    const timer = setTimeout(() => {
      load()
        .then(({ items }) => {
          if (active) set({ key, items })
        })
        .catch((e) => {
          if (active) set({ key, error: explain(e) })
        })
    }, delay)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [key, attempt])
  const { items, error } = state.key === key ? state : {}
  const status =
    !key || items ? null : error ? (
      <Card>
        <Txt color={c.red}>{error}</Txt>
        <Link label="Retry|फिर प्रयास करें" on={() => retry((x) => x + 1)} />
      </Card>
    ) : (
      <ActivityIndicator color={c.brand} />
    )
  return { items, status, reload: () => retry((x) => x + 1) }
}
