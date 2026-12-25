import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../../api/client'
import type { ColonyItem, SetupStatus } from '../../api/types'
import { fill, shortDate, useI18n } from '../../i18n'
import { navigate, setQuery, useLocation } from '../../router'
import { Button, Card, Chip, ErrorText, Spinner } from '../../ui'
import { ColonyDetail, STATUS } from './ColonyDetail'
import { NewColony } from './NewColony'
import { colonyPath, OPS_COLONIES, OPS_COLONY_NEW } from './paths'

/** /ops/colonies, /ops/colonies/new (CON-03) and /ops/colonies/{id} (CON-04). */
export function ColoniesSection({ onForbidden }: { onForbidden: () => void }) {
  const { path } = useLocation()
  if (path === OPS_COLONY_NEW) return <NewColony onForbidden={onForbidden} />
  const id = path.startsWith(`${OPS_COLONIES}/`) ? path.slice(OPS_COLONIES.length + 1) : null
  if (id) return <ColonyDetail id={id} onForbidden={onForbidden} />
  return <ColoniesList onForbidden={onForbidden} />
}

const FILTERS: (SetupStatus | '')[] = ['', 'setup', 'pilot', 'live', 'paused']

/** Every colony, newest first, with search by name or PIN code. Not a Figma frame: the way into CON-04. */
function ColoniesList({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, local, locale } = useI18n()
  const { query } = useLocation()
  const q = query.get('q') ?? ''
  const status = (query.get('status') ?? '') as SetupStatus | ''
  const [text, setText] = useState(q)
  const [items, setItems] = useState<ColonyItem[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setText(q), [q])

  const load = useCallback(
    async (cursor: string | null) => {
      setBusy(true)
      setError(null)
      const p = new URLSearchParams()
      if (q.trim()) p.set('q', q.trim())
      if (status) p.set('status', status)
      if (cursor) p.set('cursor', cursor)
      try {
        const r = await api<{ data: ColonyItem[]; next_cursor: string | null }>(
          'GET',
          `/admin/neighbourhoods${p.size ? `?${p}` : ''}`,
        )
        setItems((old) => (cursor ? [...(old ?? []), ...r.data] : r.data))
        setNext(r.next_cursor)
      } catch (e) {
        const code = e instanceof ApiError ? e.code : 'NETWORK'
        if (code === 'ROLE_FORBIDDEN') onForbidden()
        setError(err(code))
      } finally {
        setBusy(false)
      }
    },
    [q, status, onForbidden, err],
  )

  useEffect(() => {
    void load(null)
  }, [load])

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1">{t('cn_list_title')}</h1>
          <p className="text-body text-ink-2">{t('cn_list_sub')}</p>
        </div>
        <Button onClick={() => navigate(OPS_COLONY_NEW)}>+ {t('cn_new_title')}</Button>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          setQuery({ q: text.trim() || null })
        }}
        className="bg-surface border-line focus-within:border-brand flex items-center gap-2.5 rounded-xl border px-4 py-3"
      >
        <span aria-hidden className="text-body text-ink-2">
          ⌕
        </span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('cn_search')}
          aria-label={t('cn_search')}
          className="text-body text-ink placeholder:text-ink-2 min-w-0 flex-1 bg-transparent outline-none"
        />
        {busy && <Spinner />}
      </form>

      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('cn_status_short')}>
        {FILTERS.map((f) => (
          <button
            key={f || 'all'}
            role="radio"
            aria-checked={status === f}
            onClick={() => setQuery({ status: f || null })}
            className={`text-label cursor-pointer rounded-full px-3.5 py-1.5 transition-colors ${status === f ? 'bg-brand text-white' : 'border-line bg-surface text-ink hover:bg-canvas border'}`}
          >
            {f ? t(STATUS[f].label) : t('cn_all_status')}
          </button>
        ))}
      </div>

      {error && <ErrorText>{error}</ErrorText>}

      {items && items.length === 0 && !busy && (
        <Card className="flex flex-col items-start gap-3">
          <p className="text-body text-ink-2">{q || status ? t('cn_none_match') : t('cn_none')}</p>
          {!q && !status && <Button onClick={() => navigate(OPS_COLONY_NEW)}>+ {t('cn_new_title')}</Button>}
        </Card>
      )}

      {items && items.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[760px] text-left">
            <thead>
              <tr className="text-caption text-ink-2 border-line border-b">
                <th className="px-5 py-3 font-normal">{t('cn_colony')}</th>
                <th className="px-3 py-3 font-normal">{t('cn_pin')}</th>
                <th className="px-3 py-3 font-normal">{t('cn_status_short')}</th>
                <th className="px-3 py-3 text-right font-normal">{t('cn_flats')}</th>
                <th className="px-3 py-3 text-right font-normal">{t('cn_verified_short')}</th>
                <th className="px-3 py-3 text-right font-normal">{t('cn_admins')}</th>
                <th className="px-5 py-3 font-normal">{t('cn_created_on')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr
                  key={c.id}
                  onClick={() => navigate(colonyPath(c.id))}
                  className="border-line hover:bg-canvas cursor-pointer border-b last:border-b-0"
                >
                  <td className="px-5 py-3">
                    <a
                      href={colonyPath(c.id)}
                      onClick={(e) => e.preventDefault()}
                      className="text-body-strong text-ink block"
                    >
                      {local(c.name)}
                    </a>
                    <span className="text-caption text-ink-2">
                      {[local(c.area), local(c.city)].filter(Boolean).join(', ')}
                    </span>
                  </td>
                  <td className="text-body px-3 py-3">{c.pincode ?? '—'}</td>
                  <td className="px-3 py-3">
                    <span className="flex items-center gap-1.5">
                      <Chip tone={STATUS[c.status].tone}>{t(STATUS[c.status].label)}</Chip>
                      {c.open_claims > 0 && (
                        <Chip tone="accent">{fill(t('cn_claims'), { x: c.open_claims })}</Chip>
                      )}
                    </span>
                  </td>
                  <td className="text-body px-3 py-3 text-right">{c.units.toLocaleString('en-IN')}</td>
                  <td className="text-body px-3 py-3 text-right">{c.verified.toLocaleString('en-IN')}</td>
                  <td className="text-body px-3 py-3 text-right">{c.admins}</td>
                  <td className="text-body text-ink-2 px-5 py-3">{shortDate(c.created_at, locale, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {next && (
        <div>
          <Button kind="secondary" busy={busy} onClick={() => void load(next)}>
            {t('cn_more')}
          </Button>
        </div>
      )}
    </div>
  )
}
