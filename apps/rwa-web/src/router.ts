import { useEffect, useState } from 'react'

/** A tiny router: a handful of pages do not need a library. Uses the browser history (back/forward work). */
export function navigate(to: string) {
  if (to === location.pathname + location.search) return
  history.pushState(null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}

export function useLocation() {
  const read = () => ({ path: location.pathname, query: new URLSearchParams(location.search) })
  const [loc, setLoc] = useState(read)
  useEffect(() => {
    const on = () => setLoc(read())
    addEventListener('popstate', on)
    return () => removeEventListener('popstate', on)
  }, [])
  return loc
}

/** Changes query parameters without adding a history entry (search box, filter chips). */
export function setQuery(changes: Record<string, string | null>) {
  const q = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(changes)) {
    if (v) q.set(k, v)
    else q.delete(k)
  }
  const s = q.toString()
  history.replaceState(null, '', location.pathname + (s ? `?${s}` : ''))
  dispatchEvent(new PopStateEvent('popstate'))
}
