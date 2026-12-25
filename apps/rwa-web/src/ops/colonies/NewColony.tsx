import { useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '../../api/client'
import type { City, ColonyCreated, UnitRow } from '../../api/types'
import checkGreen from '../../assets/icons/check-circle-green.svg'
import { fill, useI18n } from '../../i18n'
import { navigate } from '../../router'
import { Button, Card, ErrorText, Icon } from '../../ui'
import { Field } from '../AppConfig'
import { areaKm2, BoundaryMap, centroid, selfCrossing, toPolygon, type Point } from './BoundaryMap'
import { dryRun, readSheet, type Columns } from './csv'
import { colonyPath } from './paths'

const DRAFT_KEY = 'padosi.ops.colony-draft'
const MAX_UNITS = 5000
const NEW_CITY = '__new'
const PIN = /^[1-9][0-9]{5}$/

export const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

type Draft = {
  name: string
  cityId: string
  newCity: string
  pincode: string
  main: 'hi' | 'en'
  points: Point[]
  fileName: string | null
  csv: string | null
  columns: Columns | null
}
const EMPTY: Draft = {
  name: '',
  cityId: '',
  newCity: '',
  pincode: '',
  main: 'hi',
  points: [],
  fileName: null,
  csv: null,
  columns: null,
}

function loadDraft(): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Partial<Draft> | null
    return d ? { ...EMPTY, ...d } : EMPTY
  } catch {
    return EMPTY
  }
}

/**
 * /ops/colonies/new: Figma CON-03 New colony. Name, city, PIN, main language, the blocks & flats sheet
 * (checked here first) and the boundary drawn on the map. The colony starts as a draft (`setup`):
 * residents can join after the team marks it Pilot on the colony page.
 */
export function NewColony({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, local, lang } = useI18n()
  const [d, setD] = useState<Draft>(loadDraft)
  const [cities, setCities] = useState<City[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [warned, setWarned] = useState<{ id: string; w: ColonyCreated['warnings'] } | null>(null)
  const [mapping, setMapping] = useState(false)
  /** Earlier boundaries, for Undo (a hand-drawn shape is undone in one step). */
  const [past, setPast] = useState<Point[][]>([])
  const setPoints = (next: Point[]) => {
    setPast((h) => [...h.slice(-30), d.points])
    set({ points: next })
  }
  const file = useRef<HTMLInputElement>(null)
  const set = (p: Partial<Draft>) => {
    setSaved(false)
    setD((x) => ({ ...x, ...p }))
  }

  useEffect(() => {
    api<{ data: City[] }>('GET', '/admin/cities')
      .then((r) => setCities(r.data))
      .catch((e) => {
        if (e instanceof ApiError && e.code === 'ROLE_FORBIDDEN') onForbidden()
        setCities([])
      })
  }, [onForbidden])

  const city = cities?.find((c) => c.id === d.cityId) ?? null
  const sheet = useMemo(() => {
    if (!d.csv) return null
    const s = readSheet(d.csv)
    return d.columns ? { ...s, columns: d.columns } : s
  }, [d.csv, d.columns])
  const run = useMemo(() => (sheet ? dryRun(sheet) : null), [sheet])
  const pin = useMemo(() => centroid(d.points), [d.points])
  const area = areaKm2(d.points)
  const crossed = selfCrossing(d.points) !== null

  async function pick(f: File | undefined) {
    if (!f) return
    const text = await f.text()
    set({ fileName: f.name, csv: text, columns: null })
    setMapping(false)
  }

  function saveDraft() {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    setSaved(true)
  }

  function check(): string | null {
    if (d.name.trim().length < 2) return t('cn_need_name')
    if (!city && !(d.cityId === NEW_CITY && d.newCity.trim().length >= 2)) return t('cn_need_city')
    if (d.pincode && !PIN.test(d.pincode)) return t('cn_bad_pin')
    if (d.points.length < 3) return t('cn_need_boundary')
    if (selfCrossing(d.points)) return t('cn_bad_shape')
    return null
  }

  async function create() {
    const problem = check()
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    const units: UnitRow[] = run?.units ?? []
    try {
      const out = await api<ColonyCreated>('POST', '/admin/neighbourhoods', {
        name: { en: d.name.trim() },
        city: city ? city.name : { en: d.newCity.trim() },
        ...(d.pincode ? { pincode: d.pincode } : {}),
        status: 'setup',
        location: pin,
        polygon: toPolygon(d.points),
        languages: [d.main, d.main === 'hi' ? 'en' : 'hi'],
        units: units.slice(0, MAX_UNITS),
      })
      for (let i = MAX_UNITS; i < units.length; i += MAX_UNITS) {
        setProgress(fill(t('cn_adding_flats'), { x: i, y: units.length }))
        await api('POST', `/admin/neighbourhoods/${out.id}/units`, { units: units.slice(i, i + MAX_UNITS) })
      }
      localStorage.removeItem(DRAFT_KEY)
      if (out.warnings.overlaps.length || out.warnings.pin_outside) setWarned({ id: out.id, w: out.warnings })
      else navigate(colonyPath(out.id))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      const path = e instanceof ApiError ? e.details.issues?.[0]?.path : undefined
      setError(
        code === 'INVALID_STATE_TRANSITION'
          ? t('cn_same_name')
          : path === 'polygon'
            ? t('cn_bad_shape')
            : path?.startsWith('units')
              ? fill(t('cn_bad_row'), {
                  x: e instanceof ApiError ? (e.details.issues?.[0]?.message ?? '') : '',
                })
              : err(code),
      )
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  if (warned) {
    return (
      <div className="flex max-w-[640px] flex-col gap-4">
        <h1 className="text-h1">{t('cn_created')}</h1>
        <Card className="border-accent flex flex-col gap-3 border-2">
          <p className="text-body-strong">{t('cn_warn_title')}</p>
          {warned.w.overlaps.length > 0 && (
            <p className="text-body text-ink-2">
              {fill(t('cn_warn_overlap'), { x: warned.w.overlaps.map((o) => local(o.name)).join(', ') })}
            </p>
          )}
          {warned.w.pin_outside && <p className="text-body text-ink-2">{t('cn_warn_pin')}</p>}
        </Card>
        <div>
          <Button onClick={() => navigate(colonyPath(warned.id))}>{t('cn_open')}</Button>
        </div>
      </div>
    )
  }

  const sample = run?.duplicates.slice(0, 3).join(', ')
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1">{t('cn_new_title')}</h1>
          <p className="text-body text-ink-2">{t('cn_new_sub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {saved && <span className="text-caption text-success-ink">{t('cn_draft_saved')}</span>}
          <Button kind="secondary" onClick={saveDraft} disabled={busy}>
            {t('cn_save_draft')}
          </Button>
          <Button onClick={() => void create()} busy={busy}>
            {t('cn_create')}
          </Button>
        </div>
      </header>

      {error && <ErrorText>{error}</ErrorText>}
      {progress && <p className="text-caption text-ink-2">{progress}</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(300px,1fr)_minmax(0,1.4fr)]">
        <Card className="flex flex-col gap-5 self-start">
          <Field label={t('cn_name')}>
            <input
              autoFocus
              value={d.name}
              maxLength={80}
              onChange={(e) => set({ name: e.target.value })}
              className={input}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('cn_city')}>
              <select
                value={d.cityId}
                onChange={(e) => set({ cityId: e.target.value })}
                className={`${input} cursor-pointer`}
              >
                <option value="" disabled>
                  {cities === null ? t('cn_loading') : t('cn_pick_city')}
                </option>
                {cities?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {local(c.name)}
                  </option>
                ))}
                <option value={NEW_CITY}>{t('cn_other_city')}</option>
              </select>
            </Field>
            <Field label={t('cn_pin')}>
              <input
                value={d.pincode}
                inputMode="numeric"
                maxLength={6}
                onChange={(e) => set({ pincode: e.target.value.replace(/\D/g, '') })}
                className={input}
              />
            </Field>
          </div>
          {d.cityId === NEW_CITY && (
            <Field label={t('cn_new_city')} help={t('cn_new_city_help')}>
              <input
                value={d.newCity}
                maxLength={80}
                onChange={(e) => set({ newCity: e.target.value })}
                className={input}
              />
            </Field>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-label text-ink-2">{t('cn_main_lang')}</span>
            <div className="flex gap-2" role="radiogroup" aria-label={t('cn_main_lang')}>
              {(['hi', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={d.main === l}
                  onClick={() => set({ main: l })}
                  className={`text-label cursor-pointer rounded-full px-4 py-2 transition-colors ${d.main === l ? 'bg-brand text-white' : 'border-line bg-surface text-ink hover:bg-canvas border'}`}
                >
                  {l === 'hi' ? 'हिंदी' : 'English'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-label text-ink-2">{t('cn_blocks_flats')}</span>
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="hidden"
              onChange={(e) => {
                void pick(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            {d.fileName ? (
              <div className="bg-success-subtle flex items-center gap-3 rounded-xl px-4 py-3">
                <Icon src={checkGreen} />
                <span className="text-body min-w-0 flex-1 truncate">{d.fileName}</span>
                <button
                  type="button"
                  onClick={() => file.current?.click()}
                  className="text-label text-brand-ink cursor-pointer hover:underline"
                >
                  {t('cn_replace')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => file.current?.click()}
                className="border-line-strong text-body text-ink-2 hover:bg-canvas flex cursor-pointer flex-col items-start gap-1 rounded-xl border border-dashed px-4 py-3 text-left"
              >
                <span className="text-body-strong text-ink">{t('cn_upload_csv')}</span>
                <span className="text-caption">{t('cn_upload_csv_sub')}</span>
              </button>
            )}
            {run && (
              <p className={`text-caption ${run.units.length ? 'text-accent-ink' : 'text-danger'}`}>
                {fill(t('cn_dry_run'), { b: run.blocks, f: run.units.length })}
                {run.duplicates.length > 0 &&
                  ` · ${fill(t('cn_dry_dupes'), { x: run.duplicates.length })} (${sample}${run.duplicates.length > 3 ? ', …' : ''})`}
                {run.noBlock > 0 && ` · ${fill(t('cn_dry_no_block'), { x: run.noBlock })}`}
                {run.tooLong > 0 && ` · ${fill(t('cn_dry_too_long'), { x: run.tooLong })}`}
              </p>
            )}
            {sheet && (sheet.rows[0]?.length ?? 0) > 1 && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setMapping((m) => !m)}
                  className="text-caption text-brand-ink cursor-pointer self-start hover:underline"
                >
                  {t('cn_columns')}
                </button>
                {mapping && (
                  <ColumnPicker
                    header={sheet.header ?? sheet.rows[0]!.map((_, i) => `${t('cn_column')} ${i + 1}`)}
                    value={sheet.columns}
                    onChange={(c) => set({ columns: c })}
                  />
                )}
              </div>
            )}
          </div>

          <p className="text-caption text-ink-2">{t('cn_status_note')}</p>
        </Card>

        <Card className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-h2">{t('cn_boundary')}</h2>
            <div className="flex gap-2">
              <Button
                kind="secondary"
                disabled={past.length === 0 && d.points.length === 0}
                onClick={() => {
                  if (past.length) {
                    set({ points: past[past.length - 1]! })
                    setPast((h) => h.slice(0, -1))
                  } else set({ points: d.points.slice(0, -1) })
                }}
              >
                {t('cn_undo_point')}
              </Button>
              <Button kind="secondary" disabled={d.points.length === 0} onClick={() => setPoints([])}>
                {t('cn_clear')}
              </Button>
            </div>
          </div>
          <BoundaryMap
            points={d.points}
            pin={d.points.length >= 3 ? pin : null}
            center={city?.center ?? null}
            onAdd={(p) => setPoints([...d.points, p])}
            onDraw={(ps) => setPoints(ps)}
            onChange={(ps) => setPoints(ps)}
            label={t('cn_boundary')}
          />
          {crossed && <p className="text-caption text-danger">{t('cn_bad_shape')}</p>}
          <p className="text-caption text-ink-2">
            {fill(t('cn_area_line'), {
              a: area.toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { maximumFractionDigits: 2 }),
              n: d.points.length,
            })}
          </p>
        </Card>
      </div>
    </div>
  )
}

function ColumnPicker({
  header,
  value,
  onChange,
}: {
  header: string[]
  value: Columns
  onChange: (c: Columns) => void
}) {
  const { t } = useI18n()
  const pick = (k: keyof Columns, v: string) =>
    onChange({ ...value, [k]: v === '' ? null : Number(v) } as Columns)
  const options = header.map((h, i) => (
    <option key={i} value={i}>
      {h || `${t('cn_column')} ${i + 1}`}
    </option>
  ))
  return (
    <div className="grid grid-cols-3 gap-2">
      <Field label={t('cn_col_block')}>
        <select
          value={value.block ?? ''}
          onChange={(e) => pick('block', e.target.value)}
          className={`${input} cursor-pointer`}
        >
          <option value="">{t('cn_col_none')}</option>
          {options}
        </select>
      </Field>
      <Field label={t('cn_col_flat')}>
        <select
          value={value.label}
          onChange={(e) => pick('label', e.target.value)}
          className={`${input} cursor-pointer`}
        >
          {options}
        </select>
      </Field>
      <Field label={t('cn_col_type')}>
        <select
          value={value.type ?? ''}
          onChange={(e) => pick('type', e.target.value)}
          className={`${input} cursor-pointer`}
        >
          <option value="">{t('cn_col_none')}</option>
          {options}
        </select>
      </Field>
    </div>
  )
}
