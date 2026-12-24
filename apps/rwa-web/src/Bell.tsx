import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, realtimeUrl, refresh } from './api/client'
import type { Inbox, NotificationItem } from './api/types'
import bellIcon from './assets/icons/bell.svg'
import checkGreen from './assets/icons/check-circle-green.svg'
import checkRed from './assets/icons/check-circle-red.svg'
import noticeIcon from './assets/icons/notice.svg'
import shieldIcon from './assets/icons/shield.svg'
import usersIcon from './assets/icons/users.svg'
import { fill, timeAgo, useI18n } from './i18n'
import { navigate } from './router'
import { ErrorText, Icon, Spinner } from './ui'

type Props = {
  /** Page to open when a notification is clicked. null = only mark it read. */
  routeFor: (n: NotificationItem) => string | null
}

/**
 * Bell in the top bar: unread badge, and a panel with the inbox (GET /v1/me/notifications).
 * New notifications arrive live on the WebSocket (event notification.created) and go to the top.
 * No Figma frame for the web panel yet: it follows RES-21 (Notifications centre) and the RWA menus.
 */
export function Bell({ routeFor }: Props) {
  const { t, err, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  /** First page, newest first. Also gives the badge count. */
  const load = useCallback(async () => {
    try {
      // In the portal's language, whatever the account language is.
      const inbox = await api<Inbox>('GET', `/me/notifications?lang=${lang}`)
      setItems(inbox.data)
      setUnread(inbox.unread_count)
      setCursor(inbox.next_cursor)
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'SERVER')
    } finally {
      setLoaded(true)
    }
  }, [lang])
  // The socket stays open when the language changes; it calls the newest load through this.
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  }, [load])

  // Badge on start, and again when the tab comes back into view (a socket may have dropped meanwhile).
  useEffect(() => {
    void load()
    const onShow = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [load])

  // Live updates. Reconnects with a growing wait (1 s … 30 s); 4401 means the token expired.
  useEffect(() => {
    let ws: WebSocket | null = null
    let stopped = false
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const retry = (code?: number) => {
      if (stopped) return
      tries += 1
      timer = setTimeout(
        () => {
          const ready = code === 4401 ? refresh() : Promise.resolve()
          ready.then(connect, () => retry())
        },
        Math.min(30_000, 1000 * 2 ** Math.min(tries - 1, 5)),
      )
    }

    const connect = async () => {
      let url: string
      try {
        url = await realtimeUrl()
      } catch {
        return retry()
      }
      if (stopped) return
      ws = new WebSocket(url)
      ws.onmessage = (e) => {
        let msg: { event?: string; data?: unknown }
        try {
          msg = JSON.parse(String(e.data))
        } catch {
          return
        }
        if (msg.event === 'ready') {
          // Back after a drop: fetch what came in while offline.
          if (tries > 0) void loadRef.current()
          tries = 0
        } else if (msg.event === 'notification.created') {
          // The socket sends the account's language: show it now, then fetch it in the portal's language.
          const n = msg.data as NotificationItem
          setItems((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list]))
          if (!n.read) setUnread((u) => u + 1)
          void loadRef.current()
        }
      }
      ws.onclose = (e) => retry(e.code)
    }

    void connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      ws?.close()
    }
  }, [])

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = () => {
    if (!open) void load()
    setOpen((o) => !o)
  }

  const markRead = async (body: { ids: string[] } | { all: true }) => {
    try {
      const r = await api<{ unread_count: number }>('POST', '/me/notifications/read', body)
      setUnread(r.unread_count)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'SERVER')
    }
  }

  const openItem = (n: NotificationItem) => {
    if (!n.read) {
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)))
      setUnread((u) => Math.max(0, u - 1))
      void markRead({ ids: [n.id] })
    }
    const to = routeFor(n)
    if (to) {
      setOpen(false)
      navigate(to)
    }
  }

  const markAll = () => {
    setItems((list) => list.map((x) => ({ ...x, read: true })))
    setUnread(0)
    void markRead({ all: true })
  }

  const older = async () => {
    if (!cursor) return
    setBusy(true)
    try {
      const page = await api<Inbox>('GET', `/me/notifications?cursor=${cursor}&lang=${lang}`)
      setItems((list) => [...list, ...page.data.filter((n) => !list.some((x) => x.id === n.id))])
      setCursor(page.next_cursor)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'SERVER')
    } finally {
      setBusy(false)
    }
  }

  const badge = unread > 99 ? '99+' : String(unread)
  return (
    <div ref={box} className="relative">
      <button
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unread ? `${t('notifications')}, ${fill(t('notif_unread'), { x: unread })}` : t('notifications')
        }
        className="hover:bg-canvas relative flex size-10 cursor-pointer items-center justify-center rounded-full"
      >
        <Icon src={bellIcon} />
        {unread > 0 && (
          <span className="bg-danger-strong ring-surface absolute top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] leading-none font-semibold text-white ring-2">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('notifications')}
          className="bg-surface border-line shadow-drawer fixed inset-x-3 top-16 z-30 flex max-h-[calc(100dvh-88px)] flex-col overflow-hidden rounded-[18px] border sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:max-h-[560px] sm:w-[400px]"
        >
          <div className="border-line flex items-center gap-3 border-b px-4 py-3">
            <p className="text-body-strong text-ink flex-1">{t('notifications')}</p>
            {unread > 0 && (
              <button onClick={markAll} className="text-label text-brand-ink cursor-pointer hover:underline">
                {t('mark_all_read')}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {error && (
              <div className="p-2">
                <ErrorText>{err(error)}</ErrorText>
              </div>
            )}
            {!loaded ? (
              <div className="flex justify-center py-10">
                <Spinner />
              </div>
            ) : items.length === 0 && !error ? (
              <div className="px-6 py-10 text-center">
                <p className="text-body-strong text-ink">{t('notif_empty_title')}</p>
                <p className="text-caption text-ink-2 mt-1">{t('notif_empty_body')}</p>
              </div>
            ) : (
              <ul className="flex flex-col gap-1">
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      onClick={() => openItem(n)}
                      className={`flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors ${n.read ? 'hover:bg-canvas' : 'bg-brand-subtle hover:bg-brand-subtle/70'}`}
                    >
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-full ${look(n).bg}`}
                      >
                        <Icon src={look(n).icon} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block ${n.read ? 'text-label' : 'text-body-strong'} text-ink`}>
                          {n.title}
                        </span>
                        {n.body && <span className="text-caption text-ink-2 block">{n.body}</span>}
                        <span className="text-caption text-ink-2 mt-0.5 block">
                          {timeAgo(n.created_at, lang)}
                        </span>
                      </span>
                      {!n.read && <span className="bg-brand mt-2 size-2 shrink-0 rounded-full" aria-hidden />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {cursor && (
              <div className="flex justify-center py-2">
                <button
                  onClick={() => void older()}
                  disabled={busy}
                  className="text-label text-brand-ink cursor-pointer rounded-lg px-3 py-1.5 hover:underline disabled:opacity-60"
                >
                  {busy ? t('loading') : t('show_older')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** Icon and its circle colour, picked from the notification type. */
function look(n: NotificationItem): { icon: string; bg: string } {
  if (n.type === 'rwa.join_requested') return { icon: usersIcon, bg: 'bg-accent-subtle' }
  if (n.type === 'rwa.document_submitted') return { icon: noticeIcon, bg: 'bg-accent-subtle' }
  if (n.type.endsWith('rejected')) return { icon: checkRed, bg: 'bg-danger-subtle' }
  if (n.category === 'verification') return { icon: checkGreen, bg: 'bg-success-subtle' }
  if (n.category === 'account' || n.category === 'safety') return { icon: shieldIcon, bg: 'bg-danger-subtle' }
  return { icon: bellIcon, bg: 'bg-muted' }
}
