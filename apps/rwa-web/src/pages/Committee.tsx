import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { ColonySettings, CommitteeMember, MemberRow, MembersPage, Position } from '../api/types'
import { adminRoleLabel, fill, initials, useI18n } from '../i18n'
import { useColony, useSession } from '../session'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

const POSITIONS: Position[] = ['president', 'secretary', 'treasurer', 'committee_member']

/** GET/PATCH /neighbourhoods/{id}/settings: the committee part of Colony settings (RWA-14). */
function useCommittee() {
  const { err } = useI18n()
  const { colonyId } = useColony()
  const [code, setCode] = useState<string | null>(null)
  const [data, setData] = useState<ColonySettings | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await api<ColonySettings>('GET', `/neighbourhoods/${colonyId}/settings`))
      setCode(null)
    } catch (e) {
      setCode(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [colonyId])

  useEffect(() => {
    void load()
  }, [load])

  return { data, setData, error: code ? err(code) : null, load }
}

/** Profile tab, right column: who is on the committee, and a way to add someone. */
export function CommitteeSummary({ onAdd, onManage }: { onAdd: () => void; onManage: () => void }) {
  const { t, lang } = useI18n()
  const { data, error } = useCommittee()
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-h2">{t('committee_title')}</h2>
        <button type="button" onClick={onAdd} className="text-label text-brand-ink cursor-pointer">
          {t('add_member')}
        </button>
      </div>
      {error ? (
        <ErrorText>{error}</ErrorText>
      ) : !data ? (
        <Spinner />
      ) : (
        <ul className="flex flex-col gap-3">
          {data.committee.slice(0, 5).map((m) => (
            <li key={m.membership_id} className="flex items-center gap-3">
              <Avatar text={initials(m.name)} />
              <span className="text-body min-w-0 flex-1 truncate">
                {m.name ?? '—'}
                {m.is_me && ` · ${t('you')}`}
              </span>
              {m.admin_roles[0] && <Chip tone="brand">{adminRoleLabel(m.admin_roles[0], lang)}</Chip>}
            </li>
          ))}
        </ul>
      )}
      {data && (
        <button
          type="button"
          onClick={onManage}
          className="text-label text-brand-ink cursor-pointer self-start"
        >
          {t('see_committee')}
        </button>
      )}
    </Card>
  )
}

/** Committee tab: change a role, take someone off, add a verified resident. Every change saves at once. */
export function CommitteeTab({ startAdding = false }: { startAdding?: boolean }) {
  const { t, err, lang } = useI18n()
  const { colonyId } = useColony()
  const { load: reloadMe } = useSession()
  const { data, setData, error, load } = useCommittee()
  const [busy, setBusy] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<CommitteeMember | null>(null)
  const [adding, setAdding] = useState(startAdding)

  const save = async (membershipId: string, roles: Position[], done?: (r: ColonySettings) => void) => {
    setBusy(membershipId)
    setSaveError(null)
    setNote(null)
    try {
      const r = await api<ColonySettings>('PATCH', `/neighbourhoods/${colonyId}/settings`, {
        committee: [{ membership_id: membershipId, admin_roles: roles }],
      })
      setData(r)
      done?.(r)
      // Stepped down: this admin cannot use the dashboard any more. Reloading the session moves them on.
      if (!r.can_edit) await reloadMe()
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      setSaveError(code === 'INVALID_STATE_TRANSITION' ? t('committee_last_admin') : err(code))
    } finally {
      setBusy(null)
    }
  }

  if (error)
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorText>{error}</ErrorText>
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </div>
    )
  if (!data) return <Spinner />

  const select =
    'text-body border-line-strong text-ink focus:border-brand bg-surface cursor-pointer rounded-xl border px-3 py-2 outline-none transition-colors disabled:cursor-default disabled:opacity-60'

  return (
    <div className="flex max-w-[720px] flex-col gap-4">
      <Card className="flex flex-col gap-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-h2">{t('committee_title')}</h2>
            <p className="text-caption text-ink-2">{t('committee_sub')}</p>
          </div>
          {!adding && (
            <Button kind="outline-brand" onClick={() => setAdding(true)}>
              {t('add_member')}
            </Button>
          )}
        </div>

        {adding && (
          <AddMember
            committee={data.committee}
            busy={busy !== null}
            onCancel={() => setAdding(false)}
            onAdd={(m, role) =>
              save(m.id, [role], () => {
                setAdding(false)
                setNote(fill(t('committee_added'), { x: m.name ?? '—' }))
              })
            }
          />
        )}

        {note && <p className="text-caption text-success-ink">✓ {note}</p>}
        {saveError && <ErrorText>{saveError}</ErrorText>}

        <ul className="divide-line flex flex-col divide-y">
          {data.committee.map((m) => (
            <li key={m.membership_id} className="flex flex-col gap-3 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <Avatar text={initials(m.name)} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="text-body-strong truncate">
                    {m.name ?? '—'}
                    {m.is_me && <span className="text-ink-2 font-normal"> · {t('you')}</span>}
                  </p>
                  <MemberPlace m={m} />
                </div>
                <select
                  aria-label={t('committee_role')}
                  value={POSITIONS.find((p) => m.admin_roles.includes(p)) ?? 'committee_member'}
                  disabled={busy !== null}
                  onChange={(e) => void save(m.membership_id, [e.target.value as Position])}
                  className={select}
                >
                  {POSITIONS.map((p) => (
                    <option key={p} value={p}>
                      {adminRoleLabel(p, lang)}
                    </option>
                  ))}
                </select>
                <Button kind="danger" disabled={busy !== null} onClick={() => setConfirm(m)}>
                  {t('remove')}
                </Button>
              </div>
              {confirm?.membership_id === m.membership_id && (
                <div className="bg-danger-subtle flex flex-wrap items-center gap-3 rounded-xl px-4 py-3">
                  <p className="text-body text-danger min-w-0 flex-1">
                    {m.is_me
                      ? t('committee_remove_me')
                      : fill(t('committee_remove_confirm'), { x: m.name ?? '—' })}
                  </p>
                  <Button kind="secondary" disabled={busy !== null} onClick={() => setConfirm(null)}>
                    {t('cancel')}
                  </Button>
                  <Button
                    kind="danger-fill"
                    busy={busy === m.membership_id}
                    onClick={() => void save(m.membership_id, [], () => setConfirm(null))}
                  >
                    {t('yes_remove')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

function MemberPlace({ m }: { m: { flat: string | null; block: CommitteeMember['block'] } }) {
  const { local } = useI18n()
  const text = [m.flat, m.block ? local(m.block) : null].filter(Boolean).join(' · ')
  return text ? <p className="text-caption text-ink-2 truncate">{text}</p> : null
}

/** "+ Add member": find a verified resident, pick a role, add. */
function AddMember({
  committee,
  busy,
  onCancel,
  onAdd,
}: {
  committee: CommitteeMember[]
  busy: boolean
  onCancel: () => void
  onAdd: (m: MemberRow, role: Position) => Promise<void>
}) {
  const { t, err, lang, local } = useI18n()
  const { colonyId } = useColony()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<MemberRow[] | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [picked, setPicked] = useState<MemberRow | null>(null)
  const [role, setRole] = useState<Position>('committee_member')
  const onCommittee = new Set(committee.map((m) => m.membership_id))

  // Search 300 ms after typing stops, as the Swagger note asks.
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ status: 'verified' })
      if (q.trim()) params.set('q', q.trim())
      api<MembersPage>('GET', `/neighbourhoods/${colonyId}/memberships?${params}`)
        .then((p) => {
          if (!live) return
          setFound(p.items.slice(0, 8))
          setErrorCode(null)
        })
        .catch((e) => live && setErrorCode(e instanceof ApiError ? e.code : 'NETWORK'))
    }, 300)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, colonyId])

  const input =
    'text-body border-line-strong text-ink placeholder:text-ink-2 focus:border-brand bg-surface rounded-xl border px-3 py-2.5 outline-none transition-colors'

  return (
    <div className="border-line bg-canvas flex flex-col gap-3 rounded-2xl border p-4">
      <input
        autoFocus
        aria-label={t('committee_search')}
        placeholder={t('committee_search')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setPicked(null)
        }}
        className={input}
      />
      {errorCode && <ErrorText>{err(errorCode)}</ErrorText>}
      {!found ? (
        <Spinner />
      ) : found.length === 0 ? (
        <p className="text-caption text-ink-2">{t('committee_no_match')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {found.map((m) => {
            const already = onCommittee.has(m.id)
            const chosen = picked?.id === m.id
            return (
              <li key={m.id}>
                <button
                  type="button"
                  disabled={already}
                  onClick={() => setPicked(m)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors disabled:cursor-default ${chosen ? 'bg-brand-subtle' : 'hover:bg-surface'}`}
                >
                  <Avatar text={initials(m.name)} />
                  <span className="min-w-0 flex-1">
                    <span className="text-body block truncate">{m.name ?? '—'}</span>
                    <span className="text-caption text-ink-2 block truncate">
                      {[m.unit_label, m.block ? local(m.block) : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {already && <Chip>{t('committee_already')}</Chip>}
                  {chosen && <span className="text-brand-ink">✓</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={t('committee_role')}
          value={role}
          onChange={(e) => setRole(e.target.value as Position)}
          className={`${input} cursor-pointer`}
        >
          {POSITIONS.map((p) => (
            <option key={p} value={p}>
              {adminRoleLabel(p, lang)}
            </option>
          ))}
        </select>
        <span className="flex-1" />
        <Button kind="secondary" disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button disabled={!picked} busy={busy} onClick={() => picked && void onAdd(picked, role)}>
          {t('committee_add')}
        </Button>
      </div>
    </div>
  )
}
