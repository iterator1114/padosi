import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { Funnel, FunnelStepKey, OpsColony } from '../api/types'
import { fill, useI18n, type Key } from '../i18n'
import { Card, ErrorText, Spinner } from '../ui'

const select =
  'text-label border-line text-ink bg-surface focus:border-brand h-10 cursor-pointer rounded-xl border px-3.5 outline-none'

const RANGES = [
  { days: 7, label: 'pd_7d' },
  { days: 30, label: 'pd_30d' },
  { days: 90, label: 'pd_90d' },
] as const satisfies readonly { days: number; label: Key }[]

const STEP_LABEL: Record<FunnelStepKey, Key> = {
  signed_up: 'pd_signed_up',
  colony_chosen: 'pd_colony_chosen',
  verified: 'pd_verified',
  active_this_week: 'pd_active_this_week',
}

/** A day in India, `back` days before today. */
const indiaDay = (back: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10)

/**
 * /ops/pilot: Figma CON-02 Pilot dashboard. For now only the Activation funnel card (DATA-02);
 * the KPI cards, colony table and "Needs attention" come later.
 */
export function PilotDashboard({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, local, locale } = useI18n()
  const [days, setDays] = useState<(typeof RANGES)[number]['days']>(30)
  const [colony, setColony] = useState('')
  const [colonies, setColonies] = useState<OpsColony[]>([])
  const [data, setData] = useState<Funnel | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return err(code)
    },
    [onForbidden, err],
  )

  useEffect(() => {
    api<{ data: OpsColony[] }>('GET', '/admin/neighbourhoods')
      .then((r) => setColonies(r.data))
      .catch(() => setColonies([]))
  }, [])

  useEffect(() => {
    let live = true
    setBusy(true)
    setError(null)
    const q = new URLSearchParams({ from: indiaDay(days - 1), to: indiaDay(0) })
    if (colony) q.set('neighbourhood_id', colony)
    api<Funnel>('GET', `/admin/analytics/funnel?${q}`)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(fail(e)))
      .finally(() => live && setBusy(false))
    return () => {
      live = false
    }
  }, [days, colony, fail])

  const range = t(RANGES.find((r) => r.days === days)!.label)
  const pilots = colonies.filter((c) => c.status === 'pilot').length
  const empty = data !== null && (data.steps[0]?.users ?? 0) === 0

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1">{t('pd_title')}</h1>
          <p className="text-body text-ink-2">
            {fill(t('pd_sub'), { n: pilots, range: range.toLowerCase() })}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <select
            value={colony}
            onChange={(e) => setColony(e.target.value)}
            aria-label={t('ops_all_colonies')}
            className={select}
          >
            <option value="">{t('ops_all_colonies')}</option>
            {colonies.map((c) => (
              <option key={c.id} value={c.id}>
                {local(c.name)}
              </option>
            ))}
          </select>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as typeof days)}
            aria-label={range}
            className={select}
          >
            {RANGES.map((r) => (
              <option key={r.days} value={r.days}>
                {t(r.label)}
              </option>
            ))}
          </select>
        </div>
      </header>

      <Card className="flex w-full flex-col gap-4 lg:max-w-[620px]">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2">{t('pd_funnel')}</h2>
          <p className="text-caption text-ink-2">{t('pd_cohort')}</p>
        </div>
        {error ? (
          <ErrorText>{error}</ErrorText>
        ) : !data || busy ? (
          <Spinner />
        ) : empty ? (
          <p className="text-body text-ink-2">{t('pd_empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3.5">
            {data.steps.map((s) => (
              <li
                key={s.key}
                title={
                  s.drop_off_pct === null
                    ? undefined
                    : fill(t('pd_drop'), { x: s.drop_off_pct.toLocaleString(locale) })
                }
                className="grid grid-cols-[minmax(96px,140px)_1fr_auto] items-center gap-4"
              >
                <span className="text-body text-ink">{t(STEP_LABEL[s.key])}</span>
                <span
                  role="meter"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={s.pct_of_start}
                  aria-label={fill(t('pd_of_start'), { x: s.pct_of_start.toLocaleString(locale) })}
                  className="bg-muted h-2 overflow-hidden rounded-full"
                >
                  <span
                    className="bg-brand block h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${s.pct_of_start}%` }}
                  />
                </span>
                <span className="text-label text-ink min-w-12 tabular-nums">
                  {s.users.toLocaleString(locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
