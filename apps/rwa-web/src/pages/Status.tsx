import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type {
  ColonyStatus,
  Day,
  StatusItem,
  StatusKind,
  StatusSaved,
  StatusState,
  Timing,
  Timings,
} from '../api/types'
import { fill, useI18n, type Key } from '../i18n'
import { useColony } from '../session'
import { Button, Card, Chip, ErrorText, Spinner } from '../ui'

/** In the order of Figma RWA-08 ("What"), then the kinds the design does not show. */
export const KINDS: StatusKind[] = ['water', 'power', 'lift', 'gas', 'internet', 'other']
const DAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const NOTE_MAX = 140
const HISTORY_PAGE = 12

const kindKey = (k: StatusKind) => `kind_${k}` as Key
/** "Normal", "Disrupted", "Fixed"; power is "Cut" and a lift "Under repair" when disrupted (RWA-08 Live now). */
export function stateText(t: (k: Key) => string, state: StatusState, kind?: StatusKind) {
  if (state === 'issue' && kind === 'power') return t('state_cut')
  if (state === 'issue' && kind === 'lift') return t('state_repair')
  return t(`state_${state}` as Key)
}
const TONE = { issue: 'danger', restored: 'success', ok: 'success' } as const

type Form = { kind: StatusKind; state: StatusState; eta: string; note: string }
const EMPTY_FORM: Form = { kind: 'power', state: 'issue', eta: '', note: '' }

/** "2026-12-28T18:00" for an <input type="datetime-local">, in the browser's time zone. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
const clock = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
/** "4 pm" style ETA: the time today, else with the date. */
export function etaText(iso: string, locale: string) {
  const d = new Date(iso)
  if (d.toDateString() === new Date().toDateString()) return clock(iso, locale)
  return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${clock(iso, locale)}`
}
/** "6:30 am" from "06:30" (the board's 24-hour time). */
function boardTime(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

/** RWA-08 Status updates: post what is working and what isn't, and keep the daily timings board. */
export function Status() {
  const { t, err } = useI18n()
  const { colonyId } = useColony()
  const [status, setStatus] = useState<ColonyStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(EMPTY_FORM)

  const load = useCallback(async () => {
    try {
      setStatus(await api<ColonyStatus>('GET', `/neighbourhoods/${colonyId}/status`))
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK')
    }
  }, [colonyId])

  useEffect(() => {
    void load()
    // Residents report too: keep the page fresh while it stays open.
    const timer = setInterval(() => void load(), 60_000)
    return () => clearInterval(timer)
  }, [load])

  /** A row in Live now opens it in the form, ready to update. */
  const pick = (kind: StatusKind) => {
    const s = status?.current.find((x) => x.kind === kind)
    setForm({
      kind,
      state: s?.state === 'issue' ? 'restored' : 'issue',
      eta: '',
      note: '',
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t('status_title')}</h1>
        <p className="text-body text-ink-2">{t('status_sub')}</p>
      </header>

      {error && !status && (
        <div className="flex flex-col items-start gap-3">
          <ErrorText>{err(error)}</ErrorText>
          <Button onClick={() => void load()}>{t('retry')}</Button>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="flex flex-col gap-5 md:p-6">
          <PostForm form={form} setForm={setForm} onSent={load} />
          {status ? <History rows={status.history} /> : !error && <Spinner />}
        </Card>
        <div className="flex flex-col gap-3 xl:mt-12">
          <LiveNow items={status?.current ?? null} onPick={pick} />
          <TimingsBoard />
        </div>
      </div>
    </div>
  )
}

function PostForm({
  form,
  setForm,
  onSent,
}: {
  form: Form
  setForm: (f: Form) => void
  onSent: () => Promise<void>
}) {
  const { t, err } = useI18n()
  const { colonyId } = useColony()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const set = (changes: Partial<Form>) => {
    setDone(null)
    setError(null)
    setForm({ ...form, ...changes })
  }

  const send = async () => {
    setError(null)
    setDone(null)
    if (form.state === 'issue' && form.eta && new Date(form.eta) <= new Date())
      return setError(t('err_eta_past'))
    setBusy(true)
    try {
      const r = await api<StatusSaved>('POST', `/neighbourhoods/${colonyId}/status`, {
        kind: form.kind,
        state: form.state,
        ...(form.state === 'issue' && form.eta ? { eta: new Date(form.eta).toISOString() } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      })
      setDone(t(r.merged ? 'status_sent_merged' : 'status_sent_new'))
      setForm({ ...EMPTY_FORM, kind: form.kind })
      await onSent()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.issues?.[0]?.path === 'eta')
        setError(t('err_eta_past'))
      else setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    } finally {
      setBusy(false)
    }
  }

  const pill = (active: boolean) =>
    `text-label h-10 cursor-pointer rounded-full px-4 whitespace-nowrap transition-colors ${active ? 'bg-brand text-white' : 'bg-surface border-line-strong text-ink hover:bg-canvas border'}`
  const input =
    'text-body border-line-strong text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
      className="flex flex-col gap-4"
    >
      <h2 className="text-h2">{t('post_update_title')}</h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-caption text-ink-2 pb-2">{t('f_kind')}</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={form.kind === k}
              onClick={() => set({ kind: k })}
              className={pill(form.kind === k)}
            >
              {t(kindKey(k))}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-caption text-ink-2 pb-2">{t('f_state')}</legend>
        <div className="flex flex-wrap gap-2">
          {(['ok', 'issue', 'restored'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={form.state === s}
              onClick={() => set({ state: s, ...(s === 'issue' ? {} : { eta: '' }) })}
              className={pill(form.state === s)}
            >
              {t(`state_${s}` as Key)}
            </button>
          ))}
        </div>
      </fieldset>
      {form.state === 'issue' && (
        <label className="flex flex-col gap-2 sm:max-w-[calc(50%-8px)]">
          <span className="text-caption text-ink-2">{t('f_eta')}</span>
          <input
            type="datetime-local"
            value={form.eta}
            min={toLocalInput(new Date().toISOString())}
            onChange={(e) => set({ eta: e.target.value })}
            className={input}
          />
        </label>
      )}
      <label className="flex flex-col gap-2">
        <span className="text-caption text-ink-2 flex justify-between">
          {t('f_note')}
          {form.note.length > NOTE_MAX - 30 && (
            <span className="tabular-nums">
              {form.note.length}/{NOTE_MAX}
            </span>
          )}
        </span>
        <input
          value={form.note}
          maxLength={NOTE_MAX}
          placeholder={t('note_hint')}
          onChange={(e) => set({ note: e.target.value })}
          className={input}
        />
      </label>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className={`text-caption ${done ? 'text-success-ink' : 'text-ink-2'}`}>
          {done ? `✓ ${done}` : t('post_hint')}
        </p>
        <Button type="submit" busy={busy}>
          {t('post_update')}
        </Button>
      </div>
    </form>
  )
}

/** Reports of the last 30 days, grouped by day ("Today", "Yesterday", "24 Dec"). */
function History({ rows }: { rows: ColonyStatus['history'] }) {
  const { t, locale } = useI18n()
  const [shown, setShown] = useState(HISTORY_PAGE)
  if (rows.length === 0) return <p className="text-caption text-ink-2">{t('no_history')}</p>

  const dayOf = (iso: string) => {
    const d = new Date(iso)
    const today = new Date()
    const yesterday = new Date(today.getTime() - 86_400_000)
    if (d.toDateString() === today.toDateString()) return t('today')
    if (d.toDateString() === yesterday.toDateString()) return t('yesterday')
    return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  }
  const groups: { day: string; rows: typeof rows }[] = []
  for (const h of rows.slice(0, shown)) {
    const day = dayOf(h.at)
    const last = groups.at(-1)
    if (last?.day === day) last.rows.push(h)
    else groups.push({ day, rows: [h] })
  }

  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <section key={g.day} className="flex flex-col gap-2">
          <h3 className="text-caption text-ink-2">{g.day}</h3>
          <ul className="flex flex-col gap-2">
            {g.rows.map((h, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3">
                <span className="text-caption text-ink-2 w-14 tabular-nums">{clock(h.at, locale)}</span>
                <Chip tone={TONE[h.state]}>
                  {t(kindKey(h.kind))} · {stateText(t, h.state, h.kind)}
                </Chip>
                <span className="text-caption text-ink-2">{t(h.by_rwa ? 'by_rwa' : 'by_resident')}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {rows.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + HISTORY_PAGE)}
          className="text-label text-brand-ink cursor-pointer self-start"
        >
          {t('load_more')}
        </button>
      )}
    </div>
  )
}

/**
 * Every kind with its state now. A kind nobody reported in the last 6 hours is Normal.
 * Tapping a row puts it in the form ("Fixed" for an open problem).
 */
function LiveNow({ items, onPick }: { items: StatusItem[] | null; onPick: (k: StatusKind) => void }) {
  const { t, locale } = useI18n()
  return (
    <Card className="flex flex-col gap-1">
      <h2 className="text-h2 pb-2">{t('status_now')}</h2>
      {!items ? (
        <Spinner />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {KINDS.map((k) => {
            const s = items.find((x) => x.kind === k)
            const state: StatusState = s?.state ?? 'ok'
            const label =
              s?.state === 'issue' && s.eta
                ? `${stateText(t, 'issue', k)} · ${fill(t('back_by'), { x: etaText(s.eta, locale) })}`
                : stateText(t, state, k)
            const extra =
              s?.state === 'issue'
                ? [
                    s.confirm_count > 1 ? fill(t('homes_have_it'), { x: s.confirm_count }) : null,
                    s.by_rwa ? t('rwa_badge') : null,
                  ].filter(Boolean)
                : []
            return (
              <li key={k}>
                <button
                  type="button"
                  onClick={() => onPick(k)}
                  title={s?.note ?? undefined}
                  className="hover:bg-canvas -mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="text-body block">{t(kindKey(k))}</span>
                    {extra.length > 0 && <span className="text-caption text-ink-2">{extra.join(' · ')}</span>}
                  </span>
                  <Chip tone={k === 'lift' && state === 'issue' ? 'accent' : TONE[state]}>{label}</Chip>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

type Row = { id?: string; label: string; time: string; days: Day[] }
const asRows = (data: Timing[]): Row[] => data.map(({ id, label, time, days }) => ({ id, label, time, days }))

/** Daily timings board: a read view with Edit, saved as a whole list like the backend wants. */
function TimingsBoard() {
  const { t, err } = useI18n()
  const { colonyId } = useColony()
  const [saved, setSaved] = useState<Timings | null>(null)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setSaved(await api<Timings>('GET', `/neighbourhoods/${colonyId}/timings`))
      setError(null)
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    }
  }, [colonyId, err])

  useEffect(() => {
    void load()
    // Only when the colony changes.
  }, [colonyId])

  const editing = rows !== null
  const update = (i: number, changes: Partial<Row>) =>
    setRows((r) => r && r.map((x, j) => (j === i ? { ...x, ...changes } : x)))
  const add = (label = '') => setRows((r) => [...(r ?? []), { label, time: '07:00', days: [] }])

  const save = async () => {
    if (!rows) return
    setError(null)
    if (rows.some((r) => !r.label.trim())) return setError(t('need_label'))
    setBusy(true)
    try {
      setSaved(
        await api<Timings>('PUT', `/neighbourhoods/${colonyId}/timings`, {
          items: rows.map((r) => ({
            ...(r.id ? { id: r.id } : {}),
            label: r.label.trim(),
            time: r.time,
            days: r.days,
          })),
        }),
      )
      setRows(null)
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'NETWORK'))
    } finally {
      setBusy(false)
    }
  }

  const daysText = (days: Day[]) =>
    days.length === 0 ? '' : days.map((d) => t(`day_${d}` as Key)).join(', ')
  const input =
    'text-body border-line-strong text-ink placeholder:text-ink-2 focus:border-brand rounded-xl border bg-surface px-3 py-2 outline-none transition-colors'

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-h2">{t('timings_title')}</h2>
        {saved && !editing && (
          <button
            type="button"
            onClick={() => setRows(asRows(saved.data))}
            className="text-label text-brand-ink cursor-pointer"
          >
            {t('edit')}
          </button>
        )}
      </div>

      {!saved ? (
        error ? (
          <ErrorText>{error}</ErrorText>
        ) : (
          <Spinner />
        )
      ) : !editing ? (
        saved.data.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-caption text-ink-2">{t('timings_empty')}</p>
            <button
              type="button"
              onClick={() =>
                setRows([
                  { label: t('tpl_water_supply'), time: '06:00', days: [] },
                  { label: t('tpl_garbage_van'), time: '08:00', days: [] },
                  { label: t('tpl_milk'), time: '06:30', days: [] },
                ])
              }
              className="text-label text-brand-ink cursor-pointer"
            >
              {t('add_timing')}
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {saved.data.map((x) => (
              <li key={x.id} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-body block break-words">{x.label}</span>
                  {x.days.length > 0 && <span className="text-caption text-ink-2">{daysText(x.days)}</span>}
                </span>
                <span className="text-body-strong shrink-0 tabular-nums">{boardTime(x.time)}</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          <p className="text-caption text-ink-2">{t('timings_sub')}</p>
          <ul className="flex flex-col gap-3">
            {rows.map((r, i) => (
              <li
                key={r.id ?? `new-${i}`}
                className="border-line flex flex-col gap-2 rounded-xl border p-2.5"
              >
                <div className="flex gap-2">
                  <input
                    aria-label={t('f_label')}
                    placeholder={t('f_label')}
                    value={r.label}
                    maxLength={40}
                    onChange={(e) => update(i, { label: e.target.value })}
                    className={`${input} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    aria-label={t('remove')}
                    title={t('remove')}
                    onClick={() => setRows((x) => x && x.filter((_, j) => j !== i))}
                    className="text-ink-2 hover:text-danger hover:bg-danger-subtle size-10 shrink-0 cursor-pointer rounded-xl"
                  >
                    ✕
                  </button>
                </div>
                <input
                  aria-label={t('f_time')}
                  type="time"
                  value={r.time}
                  onChange={(e) => update(i, { time: e.target.value })}
                  className={`${input} w-full`}
                />
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    aria-pressed={r.days.length === 0}
                    onClick={() => update(i, { days: [] })}
                    className={`text-caption h-7 cursor-pointer rounded-full px-2.5 ${r.days.length === 0 ? 'bg-brand text-white' : 'bg-muted text-ink-2'}`}
                  >
                    {t('every_day')}
                  </button>
                  {DAYS.map((d) => {
                    const on = r.days.includes(d)
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          update(i, {
                            days: on
                              ? r.days.filter((x) => x !== d)
                              : DAYS.filter((x) => x === d || r.days.includes(x)),
                          })
                        }
                        className={`text-caption h-7 cursor-pointer rounded-full px-2 ${on ? 'bg-brand-subtle text-brand-ink border-brand border' : 'bg-muted text-ink-2'}`}
                      >
                        {t(`day_${d}` as Key)}
                      </button>
                    )
                  })}
                </div>
              </li>
            ))}
          </ul>
          {rows.length < 20 && (
            <button
              type="button"
              onClick={() => add()}
              className="text-label text-brand-ink cursor-pointer self-start"
            >
              {t('add_timing')}
            </button>
          )}
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-2">
            <Button
              kind="secondary"
              onClick={() => {
                setRows(null)
                setError(null)
              }}
            >
              {t('cancel')}
            </Button>
            <Button busy={busy} onClick={() => void save()}>
              {t('save')}
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
