import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { Block, Essential, EssentialCategory, Essentials } from '../api/types'
import { adminRoleLabel, fill, initials, useI18n, type Key } from '../i18n'
import { useColony, useSession } from '../session'
import { Avatar, Button, Card, Chip, ErrorText, Spinner } from '../ui'

const CATEGORIES: EssentialCategory[] = [
  'emergency',
  'police',
  'medical',
  'helpline',
  'utility',
  'rwa',
  'security',
  'other',
]
const MAX_NUMBERS = 40
const TABS = ['profile', 'essentials', 'committee', 'volunteers', 'bank'] as const
type Tab = (typeof TABS)[number]
const TAB_KEY: Record<Tab, Key> = {
  profile: 'tab_profile',
  essentials: 'tab_essentials',
  committee: 'tab_committee',
  volunteers: 'tab_volunteers',
  bank: 'tab_bank',
}

/** Same rule as the backend: digits, spaces, - and a leading +, 3 to 15 digits. */
const phoneOk = (p: string) => {
  const digits = p.replace(/\D/g, '').length
  return /^\+?\d[\d -]{1,18}\d$/.test(p.trim()) && digits >= 3 && digits <= 15
}

type Row = { id?: string; category: EssentialCategory; name: string; phone: string; is_default: boolean }
const asRows = (data: Essential[]): Row[] => data.map((e) => ({ ...e }))

/** RWA-14 Colony settings: profile, essential numbers, committee. Only the numbers can be changed today. */
export function Settings() {
  const { t, err, lang } = useI18n()
  const { colonyId } = useColony()
  const [tab, setTab] = useState<Tab>('profile')
  const [saved, setSaved] = useState<Essentials | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api<Essentials>('GET', `/neighbourhoods/${colonyId}/essentials?lang=${lang}`)
      setSaved(r)
      setRows(asRows(r.data))
      setError(null)
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    }
  }, [colonyId, lang, err])

  // Default names come in the screen's language: load again when it changes.
  useEffect(() => {
    void load()
  }, [colonyId, lang])

  const dirty = saved !== null && JSON.stringify(rows) !== JSON.stringify(asRows(saved.data))
  const change = (fn: (r: Row[]) => Row[]) => {
    setJustSaved(false)
    setRows(fn)
  }
  const addNumber = () => {
    change((r) => [...r, { category: 'rwa', name: '', phone: '', is_default: false }])
    setTab('essentials')
  }

  const save = async () => {
    setError(null)
    if (rows.some((r) => !r.name.trim() || !r.phone.trim())) {
      setTab('essentials')
      return setError(t('need_name_phone'))
    }
    const bad = rows.find((r) => !phoneOk(r.phone))
    if (bad) {
      setTab('essentials')
      return setError(fill(t('bad_phone'), { x: bad.phone }))
    }
    setBusy(true)
    try {
      const r = await api<Essentials>('PUT', `/neighbourhoods/${colonyId}/essentials?lang=${lang}`, {
        items: rows.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          category: r.category,
          name: r.name.trim(),
          phone: r.phone.trim(),
        })),
      })
      setSaved(r)
      setRows(asRows(r.data))
      setJustSaved(true)
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-h1">{t('settings_title')}</h1>
          <p className="text-body text-ink-2">{t('settings_sub')}</p>
        </div>
        <div className="flex items-center gap-3">
          {dirty ? (
            <span className="text-caption text-accent-ink">{t('unsaved')}</span>
          ) : (
            justSaved && <span className="text-caption text-success-ink">✓ {t('saved')}</span>
          )}
          <Button busy={busy} disabled={!dirty} onClick={() => void save()}>
            {t('save_changes')}
          </Button>
        </div>
      </header>

      <nav role="tablist" className="border-line flex gap-6 overflow-x-auto border-b">
        {TABS.map((x) => (
          <button
            key={x}
            role="tab"
            aria-selected={tab === x}
            onClick={() => setTab(x)}
            className={`text-label -mb-px cursor-pointer border-b-2 pb-2.5 whitespace-nowrap transition-colors ${tab === x ? 'border-brand text-brand-ink' : 'text-ink-2 hover:text-ink border-transparent'}`}
          >
            {t(TAB_KEY[x])}
          </button>
        ))}
      </nav>

      {error && tab !== 'essentials' && <ErrorText>{error}</ErrorText>}

      {tab === 'profile' && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Profile />
          <div className="flex flex-col gap-4">
            <NumbersCard items={saved ? rows : null} onAdd={addNumber} onOpen={() => setTab('essentials')} />
            <CommitteeCard />
          </div>
        </div>
      )}
      {tab === 'essentials' &&
        (saved ? (
          <NumbersEditor rows={rows} edited={saved.edited} change={change} error={error} />
        ) : error ? (
          <div className="flex flex-col items-start gap-3">
            <ErrorText>{error}</ErrorText>
            <Button onClick={() => void load()}>{t('retry')}</Button>
          </div>
        ) : (
          <Spinner />
        ))}
      {tab === 'committee' && (
        <div className="max-w-[560px]">
          <CommitteeCard />
        </div>
      )}
      {(tab === 'volunteers' || tab === 'bank') && (
        <Card className="max-w-[560px]">
          <p className="text-body text-ink-2">{t('tab_soon')}</p>
        </Card>
      )}
    </div>
  )
}

/** What Padosi knows about the colony. Changing it goes through Padosi support for now. */
function Profile() {
  const { t, local } = useI18n()
  const { colonyId, dash } = useColony()
  const [blocks, setBlocks] = useState<Block[] | null>(null)

  useEffect(() => {
    api<{ items: Block[] }>('GET', `/neighbourhoods/${colonyId}/blocks`)
      .then((r) => setBlocks(r.items))
      .catch(() => setBlocks([]))
  }, [colonyId])

  const name = local(dash?.colony.name)
  const place = [local(dash?.colony.area), local(dash?.colony.city)].filter(Boolean).join(', ')
  const field = (label: Key, value: string) => (
    <div className="flex flex-col gap-2">
      <span className="text-caption text-ink-2">{t(label)}</span>
      <p className="text-body border-line bg-canvas min-h-12 rounded-xl border px-4 py-3">{value || '—'}</p>
    </div>
  )

  return (
    <Card className="flex flex-col gap-4 md:p-6">
      <div className="flex items-center gap-4">
        <span className="bg-brand-subtle text-brand-ink text-h2 flex size-16 items-center justify-center rounded-2xl">
          {initials(name)}
        </span>
        <p className="text-body-strong">{name}</p>
      </div>
      {field('colony_name', name)}
      {field('area_city', place)}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('blocks', blocks ? blocks.map((b) => local(b.name)).join(', ') : '…')}
        {field('families_label', dash ? String(dash.colony.families) : '…')}
      </div>
      <p className="text-caption text-ink-2">{t('profile_hint')}</p>
    </Card>
  )
}

/** Essential numbers, short (Profile tab, right). The full list is edited in its own tab. */
function NumbersCard({
  items,
  onAdd,
  onOpen,
}: {
  items: Row[] | null
  onAdd: () => void
  onOpen: () => void
}) {
  const { t } = useI18n()
  return (
    <Card className="flex flex-col gap-1">
      <div className="flex items-center justify-between pb-2">
        <h2 className="text-h2">{t('essentials_title')}</h2>
        <button type="button" onClick={onAdd} className="text-label text-brand-ink cursor-pointer">
          {t('add_short')}
        </button>
      </div>
      {!items ? (
        <Spinner />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {items.slice(0, 6).map((e, i) => (
            <li key={e.id ?? `new-${i}`}>
              <button
                type="button"
                onClick={onOpen}
                className="flex w-full cursor-pointer items-center gap-3 py-2.5 text-left"
              >
                <span aria-hidden className="text-ink-2 w-5 text-center">
                  {e.category === 'medical' ? '♡' : '☏'}
                </span>
                <span className="text-body min-w-0 flex-1 truncate">{e.name || '—'}</span>
                <span className="text-body-strong tabular-nums">{e.phone}</span>
              </button>
            </li>
          ))}
          {items.length > 6 && (
            <li>
              <button
                type="button"
                onClick={onOpen}
                className="text-label text-brand-ink cursor-pointer pt-2.5"
              >
                {fill(t('see_all_n'), { x: items.length })}
              </button>
            </li>
          )}
        </ul>
      )}
    </Card>
  )
}

/** The committee as far as Padosi knows it today: the signed-in admin. Adding members comes later. */
function CommitteeCard() {
  const { t, lang } = useI18n()
  const { dash } = useColony()
  const { state } = useSession()
  const me = state.kind === 'ready' ? state.me : null
  const role = dash?.me.admin_roles[0]
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-h2">{t('committee_title')}</h2>
        <span className="text-label text-ink-2" title={t('committee_soon')}>
          {t('add_member')}
        </span>
      </div>
      {me && (
        <div className="flex items-center gap-3">
          <Avatar text={initials(me.name)} />
          <span className="text-body min-w-0 flex-1 truncate">
            {me.name ?? '—'} · {t('you')}
          </span>
          {role && <Chip tone="brand">{adminRoleLabel(role, lang)}</Chip>}
        </div>
      )}
      <p className="text-caption text-ink-2">{t('committee_soon')}</p>
    </Card>
  )
}

function NumbersEditor({
  rows,
  edited,
  change,
  error,
}: {
  rows: Row[]
  edited: boolean
  change: (fn: (r: Row[]) => Row[]) => void
  error: string | null
}) {
  const { t } = useI18n()
  const update = (i: number, changes: Partial<Row>) =>
    change((r) => r.map((x, j) => (j === i ? { ...x, ...changes } : x)))
  const move = (i: number, by: -1 | 1) =>
    change((r) => {
      const next = [...r]
      const [x] = next.splice(i, 1)
      next.splice(i + by, 0, x!)
      return next
    })
  const input =
    'text-body border-line-strong text-ink placeholder:text-ink-2 focus:border-brand rounded-xl border bg-surface px-3 py-2.5 outline-none transition-colors'
  const iconBtn =
    'text-ink-2 hover:bg-canvas size-10 shrink-0 cursor-pointer rounded-xl disabled:cursor-default disabled:opacity-30'

  return (
    <Card className="flex flex-col gap-4 md:p-6">
      <div>
        <h2 className="text-h2">{t('essentials_title')}</h2>
        <p className="text-caption text-ink-2">{t('essentials_sub')}</p>
      </div>
      {!edited && (
        <p className="text-caption bg-brand-subtle text-brand-ink rounded-xl px-3 py-2">
          {t('essentials_default_hint')}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <li
            key={r.id ?? `new-${i}`}
            className="border-line grid grid-cols-[1fr_auto] items-center gap-2 rounded-2xl border p-3 md:grid-cols-[150px_minmax(0,1fr)_170px_auto]"
          >
            <select
              aria-label={t('f_category')}
              value={r.category}
              onChange={(e) => update(i, { category: e.target.value as EssentialCategory })}
              className={`${input} cursor-pointer max-md:col-span-2`}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`cat_${c}` as Key)}
                </option>
              ))}
            </select>
            <div className="relative flex min-w-0 items-center max-md:col-span-2">
              <input
                aria-label={t('f_label')}
                placeholder={t('f_label')}
                value={r.name}
                maxLength={60}
                onChange={(e) => update(i, { name: e.target.value })}
                className={`${input} w-full ${r.is_default ? 'pr-24' : ''}`}
              />
              {r.is_default && (
                <span className="absolute right-2">
                  <Chip>{t('national')}</Chip>
                </span>
              )}
            </div>
            <input
              aria-label={t('f_phone')}
              placeholder={t('f_phone')}
              inputMode="tel"
              value={r.phone}
              maxLength={22}
              onChange={(e) => update(i, { phone: e.target.value })}
              className={`${input} min-w-0 tabular-nums`}
            />
            <div className="flex">
              <button
                type="button"
                aria-label={t('move_up')}
                title={t('move_up')}
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className={iconBtn}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={t('move_down')}
                title={t('move_down')}
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
                className={iconBtn}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label={t('remove')}
                title={t('remove')}
                onClick={() => change((x) => x.filter((_, j) => j !== i))}
                className={`${iconBtn} hover:text-danger hover:bg-danger-subtle`}
              >
                ✕
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && <ErrorText>{error}</ErrorText>}
      {rows.length < MAX_NUMBERS && (
        <button
          type="button"
          onClick={() => change((r) => [...r, { category: 'rwa', name: '', phone: '', is_default: false }])}
          className="text-label text-brand-ink cursor-pointer self-start"
        >
          {t('add_number')}
        </button>
      )}
    </Card>
  )
}
