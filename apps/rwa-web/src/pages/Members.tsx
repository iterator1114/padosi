import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { Block, MemberDetail, MemberRow, MembersPage } from '../api/types'
import { RejectDialog } from '../decide'
import { adminRoleLabel, fill, initials, relationLabel, roleLabel, shortDate, useI18n } from '../i18n'
import { setQuery, useLocation } from '../router'
import { useColony, useSession } from '../session'
import { Avatar, Button, Chip, ErrorText, Spinner } from '../ui'

/** RWA-05 Members: verified residents, search, Owners / Tenants / Block filters, a drawer per person. */
export function Members() {
  const { t, err, lang, local, locale } = useI18n()
  const { colonyId, dash } = useColony()
  const { query } = useLocation()
  const q = query.get('q') ?? ''
  const role = query.get('role')
  const block = query.get('block')
  const openId = query.get('id')

  const [text, setText] = useState(q)
  const [page, setPage] = useState<MembersPage | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [removed, setRemoved] = useState<string | null>(null)

  // The top bar search also lands here with ?q=, so keep the box in step with the URL.
  useEffect(() => setText(q), [q])

  // Search 300 ms after the last key press.
  useEffect(() => {
    if (text.trim() === q) return
    const timer = setTimeout(() => setQuery({ q: text.trim() || null }), 300)
    return () => clearTimeout(timer)
  }, [text, q])

  useEffect(() => {
    api<{ items: Block[] }>('GET', `/neighbourhoods/${colonyId}/blocks`)
      .then((r) => setBlocks(r.items))
      .catch(() => setBlocks([]))
  }, [colonyId])

  const fetchPage = useCallback(
    (cursor?: string) => {
      const params = new URLSearchParams({ status: 'verified' })
      if (q) params.set('q', q)
      if (role) params.set('role', role)
      if (block) params.set('block_id', block)
      if (cursor) params.set('cursor', cursor)
      return api<MembersPage>('GET', `/neighbourhoods/${colonyId}/memberships?${params}`)
    },
    [colonyId, q, role, block],
  )

  useEffect(() => {
    let live = true
    setError(null)
    fetchPage()
      .then((p) => live && setPage(p))
      .catch((e) => live && setError(e instanceof ApiError ? e.code : 'NETWORK'))
    return () => {
      live = false
    }
  }, [fetchPage])

  async function loadMore() {
    if (!page?.next_cursor) return
    setLoadingMore(true)
    try {
      const next = await fetchPage(page.next_cursor)
      setPage({ ...next, items: [...page.items, ...next.items] })
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setLoadingMore(false)
    }
  }

  function exportCsv() {
    if (!page) return
    const head = [t('col_name'), t('col_flat'), t('col_type'), t('col_phone'), t('col_joined')]
    const rows = page.items.map((m) => [
      m.name ?? '',
      m.unit_label ?? '',
      roleLabel(m.role, lang),
      m.phone_masked ?? '',
      m.verified_at?.slice(0, 10) ?? '',
    ])
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`
    const csv = '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `members-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const filters: { key: string; label: string; active: boolean; set: Record<string, string | null> }[] = [
    { key: 'all', label: t('all'), active: !role && !block, set: { role: null, block: null } },
    {
      key: 'owner',
      label: t('owners'),
      active: role === 'owner',
      set: { role: role === 'owner' ? null : 'owner' },
    },
    {
      key: 'tenant',
      label: t('tenants'),
      active: role === 'tenant',
      set: { role: role === 'tenant' ? null : 'tenant' },
    },
    ...blocks.map((b) => ({
      key: b.id,
      label: local(b.name),
      active: block === b.id,
      set: { block: block === b.id ? null : b.id },
    })),
  ]

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="text-h1">{t('nav_members')}</h1>
          {dash && (
            <p className="text-body text-ink-2">
              {dash.colony.families} {t('families')} · {dash.colony.people} {t('people')}
            </p>
          )}
        </div>
        <Button kind="outline-brand" disabled={!page?.items.length} onClick={exportCsv}>
          {t('export_csv')}
        </Button>
      </header>

      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('search_members')}
          aria-label={t('search_members')}
          className="bg-surface border-line focus:border-brand text-body h-[42px] w-full rounded-xl border px-3.5 outline-none md:w-[340px]"
        />
        {/* On a phone the chips scroll sideways in one row. */}
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:gap-3 md:px-0">
          {filters.map((f) => (
            <button
              key={f.key}
              onClick={() => setQuery(f.set)}
              aria-pressed={f.active}
              className={`text-label h-9 shrink-0 cursor-pointer rounded-full px-4 whitespace-nowrap transition-colors ${f.active ? 'bg-brand text-white' : 'bg-surface border-line text-ink hover:bg-canvas border'}`}
            >
              {f.label}
              {f.active && page && ` ${page.total}`}
            </button>
          ))}
        </div>
      </div>

      {error && <ErrorText>{err(error)}</ErrorText>}
      {removed && (
        <p role="status" className="text-caption bg-success-subtle text-success-ink rounded-[10px] px-3 py-2">
          ✓ {removed}
        </p>
      )}

      {!page ? (
        !error && <Spinner />
      ) : (
        <div>
          {/* Phone: one card per person. */}
          <ul className="flex flex-col gap-3 md:hidden">
            {page.items.map((m) => (
              <li
                key={m.id}
                onClick={() => setQuery({ id: m.id })}
                className="bg-surface border-line flex cursor-pointer items-center gap-3 rounded-2xl border p-4"
              >
                <Avatar text={initials(m.name)} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="text-body-strong truncate">{m.name ?? '—'}</p>
                  <p className="text-caption text-ink-2 truncate">
                    {m.unit_label ?? '—'} · {m.phone_masked ?? '—'}
                  </p>
                </div>
                <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>{roleLabel(m.role, lang)}</Chip>
              </li>
            ))}
          </ul>
          <div className="bg-surface border-line overflow-hidden rounded-2xl border max-md:hidden">
            <table className="w-full table-fixed border-collapse text-left">
              <thead className="bg-muted text-label text-ink-2">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{t('col_name')}</th>
                  <th className="w-[100px] px-4 py-2.5 font-medium">{t('col_flat')}</th>
                  <th className="w-[130px] px-4 py-2.5 font-medium">{t('col_type')}</th>
                  <th className="w-[180px] px-4 py-2.5 font-medium">{t('col_phone')}</th>
                  <th className="w-[120px] px-4 py-2.5 font-medium max-xl:hidden">{t('col_joined')}</th>
                  <th className="w-[120px] px-4 py-2.5 font-medium max-xl:hidden">{t('col_status')}</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => setQuery({ id: m.id })}
                    className={`border-line cursor-pointer border-t transition-colors ${m.id === openId ? 'bg-brand-subtle' : 'hover:bg-canvas'}`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar text={initials(m.name)} />
                        <span className="text-body-strong truncate">{m.name ?? '—'}</span>
                      </div>
                    </td>
                    <td className="text-body px-4 py-3">{m.unit_label ?? '—'}</td>
                    <td className="px-4 py-3">
                      <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>{roleLabel(m.role, lang)}</Chip>
                    </td>
                    <td className="text-body text-ink-2 px-4 py-3 tabular-nums">{m.phone_masked ?? '—'}</td>
                    <td className="text-body text-ink-2 px-4 py-3 max-xl:hidden">
                      {shortDate(m.verified_at, locale)}
                    </td>
                    <td className="px-4 py-3 max-xl:hidden">
                      <Chip tone="success">{t('active')}</Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {page.items.length === 0 && (
            <p className="text-body text-ink-2 bg-surface border-line rounded-2xl border p-8 text-center md:-mt-px md:rounded-t-none">
              {t('no_members')}
            </p>
          )}
          {page.next_cursor && (
            <div className="mt-4 flex justify-center">
              <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                {t('load_more')}
              </Button>
            </div>
          )}
        </div>
      )}

      {openId && (
        <MemberDrawer
          id={openId}
          row={page?.items.find((m) => m.id === openId)}
          onClose={() => setQuery({ id: null })}
          onRemoved={(name) => {
            setPage((p) =>
              p ? { ...p, total: p.total - 1, items: p.items.filter((m) => m.id !== openId) } : p,
            )
            setRemoved(fill(t('removed_x'), { x: name }))
            setQuery({ id: null })
          }}
        />
      )}
    </div>
  )
}

function MemberDrawer({
  id,
  row,
  onClose,
  onRemoved,
}: {
  id: string
  row?: MemberRow
  onClose: () => void
  onRemoved: (name: string) => void
}) {
  const { t, err, lang, local, locale } = useI18n()
  const { colonyId, dash, reload } = useColony()
  const { state } = useSession()
  const [detail, setDetail] = useState<MemberDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [removing, setRemoving] = useState(false)
  // The admin's own home: leaving is move-out in the app, not "Remove".
  const mine =
    state.kind === 'ready' && state.me.memberships.some((m) => m.id === id && m.neighbourhood_id === colonyId)

  async function remove(reason: string) {
    setRemoving(true)
    setError(null)
    try {
      await api('POST', `/neighbourhoods/${colonyId}/memberships/${id}/remove`, { reason })
      setAsking(false)
      void reload()
      onRemoved(m?.name ?? '—')
    } catch (e) {
      setAsking(false)
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    } finally {
      setRemoving(false)
    }
  }

  useEffect(() => {
    let live = true
    setDetail(null)
    setError(null)
    api<MemberDetail>('GET', `/neighbourhoods/${colonyId}/memberships/${id}`)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(e instanceof ApiError ? e.code : 'NETWORK'))
    return () => {
      live = false
    }
  }, [colonyId, id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !asking && onClose()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onClose, asking])

  const m = detail ?? row
  const verifiedHow =
    detail?.verification_method === 'household' && detail.verified_by != null
      ? fill(t('added_by_x'), { x: detail.verified_by })
      : detail?.verified_by != null
        ? `${t('verified_by')} ${detail.verified_by}`
        : detail?.verification_method === 'vouch'
          ? t('by_neighbours')
          : detail?.verification_method === 'founding'
            ? t('by_padosi')
            : detail?.verification_method === 'document'
              ? t('by_document')
              : ''

  return (
    <div className="bg-scrim fixed inset-0 z-30 flex justify-end" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={m?.name ?? t('details')}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface shadow-drawer flex h-full w-full flex-col gap-4 overflow-y-auto px-5 py-5 sm:w-[440px] sm:px-7 sm:py-6"
      >
        <div className="flex justify-end">
          <button
            onClick={onClose}
            aria-label={t('close')}
            className="text-h2 text-ink-2 cursor-pointer leading-none"
          >
            ✕
          </button>
        </div>
        {!m ? (
          error ? (
            <ErrorText>{err(error)}</ErrorText>
          ) : (
            <Spinner />
          )
        ) : (
          <>
            <Avatar text={initials(m.name)} size={64} />
            <div>
              <h2 className="text-h1">{m.name ?? '—'}</h2>
              <p className="text-body text-ink-2">
                {m.unit_label ?? '—'} · {local(dash?.colony.name)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>{roleLabel(m.role, lang)}</Chip>
              <Chip tone="success">{t('verified')}</Chip>
              {detail?.admin_roles.map((r) => (
                <Chip key={r} tone="accent">
                  {adminRoleLabel(r, lang)}
                </Chip>
              ))}
            </div>
            {error && <ErrorText>{err(error)}</ErrorText>}
            <Block title={t('col_phone')}>{m.phone_masked ?? '—'}</Block>
            <Block title={t('family')}>
              {!detail
                ? '…'
                : detail.household.length === 0
                  ? t('no_family')
                  : detail.household.map((f) => (
                      <span key={f.membership_id} className="block">
                        {[
                          f.name ?? '—',
                          f.relation ? relationLabel(f.relation, lang) : roleLabel(f.role, lang),
                          f.senior ? t('senior') : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    ))}
            </Block>
            <Block title={t('details')}>{t('vehicles_later')}</Block>
            <Block title={t('joined_on')}>
              {shortDate(m.verified_at, locale, true)}
              {verifiedHow && ` · ${verifiedHow}`}
            </Block>
            {!mine && (
              <div className="border-line mt-auto border-t pt-4">
                <Button kind="danger" full onClick={() => setAsking(true)}>
                  {t('remove_from_colony')}
                </Button>
              </div>
            )}
          </>
        )}
      </aside>
      {asking && m && (
        // Clicks on this dialog's backdrop must not also close the drawer behind it.
        <div onClick={(e) => e.stopPropagation()}>
          <RejectDialog
            count={1}
            busy={removing}
            danger
            title={fill(t('remove_title'), { x: m.name ?? '—' })}
            help={t('remove_help')}
            placeholder={t('remove_placeholder')}
            submitLabel={t('remove_from_colony')}
            onCancel={() => setAsking(false)}
            onReject={(reason) => void remove(reason)}
          />
        </div>
      )}
    </div>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-line flex flex-col gap-1 border-t pt-4">
      <h3 className="text-label text-ink-2">{title}</h3>
      <p className="text-body">{children}</p>
    </section>
  )
}
