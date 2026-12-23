import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { DocumentDecideResult, MemberRow, MembersPage } from '../api/types'
import checkGreen from '../assets/icons/check-circle-green.svg'
import { DecideMessage, RejectDialog, useDecide } from '../decide'
import { initials, requestedAgo, roleLabel, useI18n } from '../i18n'
import { DocumentReview, Proof } from '../proof'
import { useColony } from '../session'
import { Avatar, Button, Checkbox, Chip, ErrorText, Icon, Spinner, useMedia } from '../ui'

/** RWA-04 Approvals: pending join requests, bulk approve, reject with a reason, details on the right. */
export function Approvals() {
  const { t, err, lang } = useI18n()
  const { colonyId } = useColony()
  const [page, setPage] = useState<MembersPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [sheetId, setSheetId] = useState<string | null>(null)
  // Table + right panel need about 1280 px; smaller screens get cards.
  const wide = useMedia('(min-width: 1280px)')
  const [rejectIds, setRejectIds] = useState<string[] | null>(null)
  const [docMessage, setDocMessage] = useState<{ ok: boolean; text: string } | null>(null)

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
  const { decide, busy, message, clearMessage } = useDecide((ids) => {
    setDocMessage(null)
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

  // Approved: the row leaves. Asked for another: the row stays, waiting for a new document.
  const onDocumentDecided = (id: string, result: DocumentDecideResult, text: string) => {
    clearMessage()
    setDocMessage({ ok: true, text })
    setPage((p) => {
      if (!p) return p
      if (result.membership_status === 'verified')
        return { ...p, items: p.items.filter((m) => m.id !== id), total: Math.max(0, p.total - 1) }
      return { ...p, items: p.items.map((m) => (m.id === id ? { ...m, document: null } : m)) }
    })
    setChecked((c) => new Set([...c].filter((x) => x !== id)))
    if (result.membership_status === 'verified') setSheetId(null)
  }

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
  const sheet = page.items.find((m) => m.id === sheetId) ?? null

  // Details of one request: the right panel on a wide screen, a sheet on a phone.
  const details = (m: MemberRow) => (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-h2">{t('details')}</h2>
        {!wide && (
          <button
            onClick={() => setSheetId(null)}
            aria-label={t('close')}
            className="text-h2 text-ink-2 cursor-pointer leading-none"
          >
            ✕
          </button>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Avatar text={initials(m.name)} size={40} />
        <div className="min-w-0">
          <p className="text-body-strong truncate">{m.name ?? '—'}</p>
          <p className="text-caption text-ink-2">
            {m.unit_label ?? '—'} · {roleLabel(m.role, lang)}
          </p>
        </div>
      </div>
      {!m.document && (
        <p className="text-caption bg-accent-subtle text-accent-ink rounded-[10px] px-3 py-2">
          {t('no_document')}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        <li className="text-label flex items-center gap-2">
          <Icon src={checkGreen} />
          {t('check_phone')}
        </li>
        <li className="text-label flex items-center gap-2">
          <Icon src={checkGreen} />
          {t('check_flat')}
        </li>
        {m.vouch_count > 0 && (
          <li className="text-label flex items-center gap-2">
            <Icon src={checkGreen} />
            {m.vouch_count}/2 {t('check_vouch')}
          </li>
        )}
      </ul>
      {m.document ? (
        <>
          {/* key: a new panel (and a new link) for each document. */}
          <DocumentReview
            key={m.document.id}
            m={{ ...m, document: m.document }}
            onDecided={onDocumentDecided}
          />
          <Button full kind="danger" disabled={busy !== null} onClick={() => setRejectIds([m.id])}>
            {t('reject_resident')}
          </Button>
        </>
      ) : (
        <>
          <Button
            full
            busy={busy === `approve:${m.id}`}
            disabled={busy !== null}
            onClick={() => void decide([m.id], 'approve', undefined, `approve:${m.id}`)}
          >
            {t('approve')}
          </Button>
          <Button full kind="danger" disabled={busy !== null} onClick={() => setRejectIds([m.id])}>
            {t('reject_with_reason')}
          </Button>
        </>
      )}
    </>
  )

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t('nav_approvals')}</h1>
        <p className="text-body text-ink-2">
          {page.total} {t('residents_waiting')}
        </p>
      </header>

      {checked.size > 0 && (
        <div className="bg-brand-subtle sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] px-4 py-2.5">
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

      <DecideMessage message={message ?? docMessage} />
      {error && <ErrorText>{err(error)}</ErrorText>}

      {page.items.length === 0 ? (
        <div className="bg-surface border-line rounded-2xl border p-10 text-center">
          <h2 className="text-h2">{t('empty_approvals_title')}</h2>
          <p className="text-body text-ink-2 mt-1">{t('empty_approvals_body')}</p>
        </div>
      ) : (
        <div className="flex items-start gap-6">
          <div className="min-w-0 flex-1">
            {wide ? (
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
                            <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>
                              {roleLabel(m.role, lang)}
                            </Chip>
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
            ) : (
              <ul className="flex flex-col gap-3">
                {page.items.map((m) => (
                  <li
                    key={m.id}
                    onClick={() => setSheetId(m.id)}
                    className={`border-line flex cursor-pointer flex-col gap-3 rounded-2xl border p-4 ${checked.has(m.id) ? 'bg-brand-subtle' : 'bg-surface'}`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="pt-2.5" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={checked.has(m.id)}
                          onChange={() => toggle(m.id)}
                          label={m.name ?? m.id}
                        />
                      </span>
                      <Avatar text={initials(m.name)} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="text-body-strong truncate">{m.name ?? '—'}</p>
                        <p className="text-caption text-ink-2">
                          {m.unit_label ?? '—'} · {requestedAgo(m.requested_at, lang)}
                        </p>
                      </div>
                      <Chip tone={m.role === 'owner' ? 'brand' : 'muted'}>{roleLabel(m.role, lang)}</Chip>
                    </div>
                    <p className="text-caption text-ink-2">
                      {t('col_proof')}: <Proof m={m} />
                    </p>
                    <div className="flex gap-2 *:flex-1" onClick={(e) => e.stopPropagation()}>
                      <Button kind="secondary" disabled={busy !== null} onClick={() => setRejectIds([m.id])}>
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
                  </li>
                ))}
              </ul>
            )}
            {page.next_cursor && (
              <div className="mt-4 flex justify-center">
                <Button kind="secondary" busy={loadingMore} onClick={() => void loadMore()}>
                  {t('load_more')}
                </Button>
              </div>
            )}
          </div>

          {wide && (
            <aside className="bg-surface border-line sticky top-0 flex w-[320px] shrink-0 flex-col gap-4 rounded-2xl border p-5">
              {open ? details(open) : <p className="text-body text-ink-2">{t('pick_row')}</p>}
            </aside>
          )}
        </div>
      )}

      {/* Phone and tablet: the details open as a sheet over the list. */}
      {!wide && sheet && (
        <div
          className="bg-scrim fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6"
          onClick={() => setSheetId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-surface shadow-drawer flex max-h-[90%] w-full flex-col gap-4 overflow-y-auto rounded-t-3xl p-6 sm:w-[440px] sm:rounded-3xl"
          >
            {details(sheet)}
          </div>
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
