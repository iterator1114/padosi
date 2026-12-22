import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { MemberRow, MembersPage } from '../api/types'
import checkGreen from '../assets/icons/check-circle-green.svg'
import { DecideMessage, RejectDialog, useDecide } from '../decide'
import { initials, requestedAgo, roleLabel, useI18n } from '../i18n'
import { useColony } from '../session'
import { Avatar, Button, Checkbox, Chip, ErrorText, Icon, Spinner } from '../ui'

/** RWA-04 Approvals: pending join requests, bulk approve, reject with a reason, details on the right. */
export function Approvals() {
  const { t, err, lang } = useI18n()
  const { colonyId } = useColony()
  const [page, setPage] = useState<MembersPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [rejectIds, setRejectIds] = useState<string[] | null>(null)

  const fetchPage = useCallback(
    (cursor?: string) =>
      api<MembersPage>(
        'GET',
        `/neighbourhoods/${colonyId}/memberships?status=pending${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      ),
    [colonyId],
  )

  const load = useCallback(async () => {
    try {
      setError(null)
      setPage(await fetchPage())
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [fetchPage])

  useEffect(() => {
    void load()
  }, [load])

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

  // Decided rows (and rows someone else decided meanwhile) leave the list.
  const { decide, busy, message } = useDecide((ids) => {
    setRejectIds(null)
    setChecked((c) => new Set([...c].filter((id) => !ids.includes(id))))
    setPage(
      (p) =>
        p && {
          ...p,
          items: p.items.filter((m) => !ids.includes(m.id)),
          total: Math.max(0, p.total - ids.length),
        },
    )
  })

  if (!page) {
    return error ? (
      <div className="flex max-w-[480px] flex-col items-start gap-3">
        <ErrorText>{err(error)}</ErrorText>
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </div>
    ) : (
      <Spinner />
    )
  }

  // The open row; the first one when none is picked (or the picked one was decided).
  const open = page.items.find((m) => m.id === openId) ?? page.items[0] ?? null
  const allChecked = page.items.length > 0 && page.items.every((m) => checked.has(m.id))
  const toggle = (id: string) =>
    setChecked((c) => {
      const n = new Set(c)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  // The backend takes at most 50 ids in one call.
  const selected = [...checked].slice(0, 50)

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t('nav_approvals')}</h1>
        <p className="text-body text-ink-2">
          {page.total} {t('residents_waiting')}
        </p>
      </header>

      {checked.size > 0 && (
        <div className="bg-brand-subtle flex items-center gap-4 rounded-[14px] px-4 py-2.5">
          <Checkbox checked onChange={() => setChecked(new Set())} label={t('clear')} />
          <p className="text-label text-brand-ink flex-1">
            {checked.size} {t('selected')}
          </p>
          <Button kind="secondary" onClick={() => setChecked(new Set())}>
            {t('clear')}
          </Button>
          <Button kind="danger" disabled={busy !== null} onClick={() => setRejectIds(selected)}>
            {t('reject')} {selected.length}
          </Button>
          <Button
            busy={busy === 'bulk'}
            disabled={busy !== null}
            onClick={() => void decide(selected, 'approve', undefined, 'bulk')}
          >
            {t('approve')} {selected.length}
          </Button>
        </div>
      )}

      <DecideMessage message={message} />
      {error && <ErrorText>{err(error)}</ErrorText>}

      {page.items.length === 0 ? (
        <div className="bg-surface border-line rounded-2xl border p-10 text-center">
          <h2 className="text-h2">{t('empty_approvals_title')}</h2>
          <p className="text-body text-ink-2 mt-1">{t('empty_approvals_body')}</p>
        </div>
      ) : (
        <div className="flex items-start gap-6">
          <div className="min-w-0 flex-1">
            <div className="bg-surface border-line overflow-hidden rounded-2xl border">
              <table className="w-full table-fixed border-collapse text-left">
                <thead className="bg-muted text-label text-ink-2">
                  <tr>
                    <th className="w-[56px] px-4 py-2.5">
                      <Checkbox
                        checked={allChecked}
                        onChange={() =>
                          setChecked(allChecked ? new Set() : new Set(page.items.map((m) => m.id)))
                        }
                        label={t('selected')}
                      />
                    </th>
                    <th className="px-4 py-2.5 font-medium">{t('col_resident')}</th>
                    <th className="w-[96px] px-4 py-2.5 font-medium">{t('col_flat')}</th>
                    <th className="w-[124px] px-4 py-2.5 font-medium">{t('col_type')}</th>
                    <th className="w-[170px] px-4 py-2.5 font-medium">{t('col_proof')}</th>
                    <th className="w-[210px] px-4 py-2.5 font-medium">{t('col_actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((m) => {
                    const isChecked = checked.has(m.id)
                    return (
                      <tr
                        key={m.id}
                        onClick={() => setOpenId(m.id)}
                        className={`border-line cursor-pointer border-t transition-colors ${isChecked || m.id === open?.id ? 'bg-brand-subtle' : 'hover:bg-canvas'}`}
                      >
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={isChecked}
                            onChange={() => toggle(m.id)}
                            label={m.name ?? m.id}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <Avatar text={initials(m.name)} />
                            <div className="min-w-0">
                              <p className="text-body-strong truncate">{m.name ?? '—'}</p>
                              <p className="text-caption text-ink-2 truncate">
                                {requestedAgo(m.requested_at, lang)}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="text-body px-4 py-3">{m.unit_label ?? '—'}</td>
                        <td className="px-4 py-3">
                          <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>{roleLabel(m.role, lang)}</Chip>
                        </td>
                        <td className="text-caption text-ink-2 px-4 py-3">
                          <Proof m={m} />
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-2">
                            <Button
                              kind="secondary"
                              disabled={busy !== null}
                              onClick={() => setRejectIds([m.id])}
                            >
                              {t('reject')}
                            </Button>
                            <Button
                              busy={busy === `approve:${m.id}`}
                              disabled={busy !== null}
                              onClick={() => void decide([m.id], 'approve', undefined, `approve:${m.id}`)}
                            >
                              {t('approve')}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {page.next_cursor && (
              <div className="mt-4 flex justify-center">
                <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                  {t('load_more')}
                </Button>
              </div>
            )}
          </div>

          <aside className="bg-surface border-line sticky top-0 flex w-[320px] shrink-0 flex-col gap-4 rounded-2xl border p-5">
            {open ? (
              <>
                <h2 className="text-h2">{t('details')}</h2>
                <div className="flex items-center gap-3">
                  <Avatar text={initials(open.name)} size={40} />
                  <div className="min-w-0">
                    <p className="text-body-strong truncate">{open.name ?? '—'}</p>
                    <p className="text-caption text-ink-2">
                      {open.unit_label ?? '—'} · {roleLabel(open.role, lang)}
                    </p>
                  </div>
                </div>
                <p className="text-caption bg-accent-subtle text-accent-ink rounded-[10px] px-3 py-2">
                  {t('no_document')}
                </p>
                <ul className="flex flex-col gap-2">
                  <li className="text-label flex items-center gap-2">
                    <Icon src={checkGreen} />
                    {t('check_phone')}
                  </li>
                  <li className="text-label flex items-center gap-2">
                    <Icon src={checkGreen} />
                    {t('check_flat')}
                  </li>
                  {open.vouch_count > 0 && (
                    <li className="text-label flex items-center gap-2">
                      <Icon src={checkGreen} />
                      {open.vouch_count}/2 {t('check_vouch')}
                    </li>
                  )}
                </ul>
                <Button
                  full
                  busy={busy === `approve:${open.id}`}
                  disabled={busy !== null}
                  onClick={() => void decide([open.id], 'approve', undefined, `approve:${open.id}`)}
                >
                  {t('approve')}
                </Button>
                <Button full kind="danger" disabled={busy !== null} onClick={() => setRejectIds([open.id])}>
                  {t('reject_with_reason')}
                </Button>
              </>
            ) : (
              <p className="text-body text-ink-2">{t('pick_row')}</p>
            )}
          </aside>
        </div>
      )}

      {rejectIds && (
        <RejectDialog
          count={rejectIds.length}
          busy={busy !== null}
          onCancel={() => setRejectIds(null)}
          onReject={(reason) => void decide(rejectIds, 'reject', reason, 'reject')}
        />
      )}
    </div>
  )
}

/** No documents yet: show how the resident asked to be verified. */
function Proof({ m }: { m: MemberRow }) {
  const { t } = useI18n()
  if (m.requested_method === 'vouch') {
    return (
      <span>
        {t('asked_neighbours')} · {m.vouch_count}/2
      </span>
    )
  }
  if (m.requested_method === 'rwa_approval') return <span>{t('asked_rwa')}</span>
  return <span>{t('not_chosen')}</span>
}
