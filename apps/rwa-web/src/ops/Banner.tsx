import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { AppBanner, BannerList, BannerSeverity, OpsColony } from '../api/types'
import { DecideMessage } from '../decide'
import { fill, useI18n, type Key } from '../i18n'
import { Button, Card, ErrorText, Spinner } from '../ui'
import { Field } from './AppConfig'

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'
const TYPES: { value: BannerSeverity; label: Key }[] = [
  { value: 'info', label: 'bn_info' },
  { value: 'warning', label: 'bn_warning' },
  { value: 'outage', label: 'bn_outage' },
]
/** The banner in the app, by type (CON-14 preview: warning = cream with an amber bolt). */
const LOOK: Record<BannerSeverity, string> = {
  info: 'bg-brand-subtle text-brand-ink',
  warning: 'bg-accent-subtle text-ink',
  outage: 'bg-danger-subtle text-danger',
}
const BOLT: Record<BannerSeverity, string> = {
  info: 'text-brand',
  warning: 'text-accent-ink',
  outage: 'text-danger',
}

/** "Hide after" choices, like "Today 6:00 pm". Only times in the future; at most 7 days away. */
function hideChoices(now: Date, locale: string, t: (k: Key) => string) {
  const at = (d: Date) => d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  const day = (d: Date) =>
    d.toDateString() === now.toDateString()
      ? t('bn_today')
      : d.toDateString() === new Date(now.getTime() + 86_400_000).toDateString()
        ? t('bn_tomorrow')
        : d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const clock = (days: number, h: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(h, 0, 0, 0)
    return d
  }
  const list = [
    new Date(now.getTime() + 3_600_000),
    new Date(now.getTime() + 2 * 3_600_000),
    clock(0, 18),
    clock(0, 23),
    clock(1, 10),
    clock(1, 18),
    clock(3, 18),
    clock(7, 9),
  ]
    .filter((d) => d.getTime() > now.getTime() + 10 * 60_000)
    .filter((d) => d.getTime() - now.getTime() <= 7 * 86_400_000)
    .sort((a, b) => a.getTime() - b.getTime())
  const seen = new Set<string>()
  return list
    .map((d) => ({ value: d.toISOString(), label: `${day(d)} ${at(d)}` }))
    .filter((c) => !seen.has(c.label) && seen.add(c.label))
}

type Form = { severity: BannerSeverity; en: string; hi: string; colony: string; hideAt: string; notify: boolean }

/**
 * CON-14 "App banner & broadcast". Left: the form. Right: how it looks in the app (after Preview),
 * what shows now, and the history.
 */
export function BannerTab({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, local, locale } = useI18n()
  const [data, setData] = useState<BannerList | null>(null)
  const [colonies, setColonies] = useState<OpsColony[]>([])
  const [now, setNow] = useState(() => new Date())
  const choices = useMemo(() => hideChoices(now, locale, t), [now, locale, t])
  const blank = useCallback(
    (): Form => ({ severity: 'info', en: '', hi: '', colony: '', hideAt: '', notify: false }),
    [],
  )
  const [form, setForm] = useState<Form>(blank)
  const [shown, setShown] = useState<{ severity: BannerSeverity; en: string; hi: string } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }))

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return e instanceof ApiError && e.details.issues?.[0] ? e.details.issues[0].message : err(code)
    },
    [onForbidden, err],
  )

  const load = useCallback(async () => {
    try {
      setData(await api<BannerList>('GET', '/admin/banners'))
      setNow(new Date())
    } catch (e) {
      setLoadError(fail(e))
    }
  }, [fail])

  useEffect(() => {
    void load()
    api<{ data: OpsColony[] }>('GET', '/admin/neighbourhoods')
      .then((r) => setColonies(r.data.filter((c) => c.status !== 'paused')))
      .catch(() => setColonies([]))
  }, [load])

  if (loadError) return <ErrorText>{loadError}</ErrorText>
  if (!data) return <Spinner />

  // The first choice ("in 1 hour" or the nearest) until the user picks one.
  const hideAt = form.hideAt || choices[0]?.value || ''
  const problem = !form.en.trim()
    ? t('bn_need_text')
    : !hideAt || new Date(hideAt).getTime() <= Date.now()
      ? t('bn_need_future')
      : null
  const preview = shown ?? { severity: form.severity, en: form.en, hi: form.hi }
  const previewText = local({
    en: preview.en.trim() || t('bn_preview_empty'),
    hi: preview.hi.trim() || undefined,
  })

  async function publish() {
    if (problem) return
    const who = form.colony ? local(colonies.find((c) => c.id === form.colony)?.name) : t('bn_all_colonies')
    if (!confirm(fill(t('bn_confirm'), { x: who }))) return
    setBusy('publish')
    setMessage(null)
    try {
      await api<AppBanner>('POST', '/admin/banners', {
        severity: form.severity,
        text: { en: form.en.trim(), hi: form.hi.trim() || undefined },
        neighbourhood_id: form.colony || null,
        hide_at: hideAt,
        notify_rwa: form.notify,
      })
      setForm(blank())
      setShown(null)
      setMessage({ ok: true, text: t('bn_published') })
      await load()
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(null)
    }
  }

  async function end(b: AppBanner) {
    if (!confirm(t('bn_end_confirm'))) return
    setBusy(b.id)
    setMessage(null)
    try {
      await api<AppBanner>('POST', `/admin/banners/${b.id}/end`)
      setMessage({ ok: true, text: t('bn_ended') })
      await load()
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(null)
    }
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const duration = (m: number) =>
    m < 60
      ? fill(t('bn_min'), { x: m })
      : m < 24 * 60
        ? fill(t('bn_hours'), { x: Math.round(m / 60) })
        : fill(t(Math.round(m / 1440) === 1 ? 'bn_day' : 'bn_days'), { x: Math.round(m / 1440) })
  const typeLabel = (s: BannerSeverity) => t(TYPES.find((x) => x.value === s)!.label)
  const where = (b: AppBanner) => (b.neighbourhood ? local(b.neighbourhood.name) : t('bn_all_colonies'))

  return (
    <div className="flex flex-col gap-5">
      <DecideMessage message={message} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card className="flex flex-col gap-4 md:p-6">
          <div className="flex flex-col gap-2">
            <span className="text-caption text-ink-2">{t('bn_type')}</span>
            <div role="radiogroup" className="flex flex-wrap gap-2">
              {TYPES.map((x) => (
                <button
                  key={x.value}
                  role="radio"
                  aria-checked={form.severity === x.value}
                  onClick={() => set({ severity: x.value })}
                  className={`text-label cursor-pointer rounded-full border px-3.5 py-1.5 transition-colors ${
                    form.severity === x.value
                      ? 'bg-brand border-brand text-white'
                      : 'border-line-strong bg-surface text-ink hover:bg-canvas'
                  }`}
                >
                  {t(x.label)}
                </button>
              ))}
            </div>
          </div>
          <Field label={t('bn_msg_en')}>
            <input
              maxLength={200}
              value={form.en}
              onChange={(e) => set({ en: e.target.value })}
              className={input}
            />
          </Field>
          <Field label={t('bn_msg_hi')}>
            <input
              maxLength={200}
              value={form.hi}
              placeholder={t('bn_msg_hi_help')}
              onChange={(e) => set({ hi: e.target.value })}
              className={input}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('bn_who')}>
              <select
                value={form.colony}
                onChange={(e) => set({ colony: e.target.value })}
                className={`${input} cursor-pointer`}
              >
                <option value="">{t('bn_all_colonies')}</option>
                {colonies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {local(c.name)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('bn_hide_after')}>
              <select
                value={hideAt}
                onChange={(e) => set({ hideAt: e.target.value })}
                onFocus={() => setNow(new Date())}
                className={`${input} cursor-pointer`}
              >
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <label className="flex cursor-pointer items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={form.notify}
              onClick={() => set({ notify: !form.notify })}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${form.notify ? 'bg-brand' : 'bg-line-strong'}`}
            >
              <span
                className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${form.notify ? 'left-[22px]' : 'left-0.5'}`}
              />
            </button>
            <span className="text-body text-ink">{t('bn_notify_rwa')}</span>
          </label>
          {problem && form.en.trim() && <ErrorText>{problem}</ErrorText>}
          <div className="flex justify-end gap-3">
            <Button
              kind="secondary"
              onClick={() => {
                setShown({ severity: form.severity, en: form.en, hi: form.hi })
                document.getElementById('banner-preview')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
              }}
            >
              {t('bn_preview_btn')}
            </Button>
            <Button busy={busy === 'publish'} disabled={problem !== null} onClick={() => void publish()}>
              {t('bn_publish')}
            </Button>
          </div>
        </Card>

        <div className="flex flex-col gap-5">
          <Card className="flex flex-col gap-4" >
            <h2 id="banner-preview" className="text-h2">
              {t('bn_preview')}
            </h2>
            <div className="bg-canvas border-line-strong flex flex-col gap-2 rounded-[22px] border p-3">
              <div className={`flex items-start gap-2.5 rounded-xl px-3 py-3 ${LOOK[preview.severity]}`}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden
                  className={`mt-0.5 shrink-0 ${BOLT[preview.severity]}`}
                >
                  <path
                    d="M3.33 11.67a.83.83 0 0 1-.65-1.36l8.25-8.5a.42.42 0 0 1 .72.38l-1.6 5.02a.83.83 0 0 0 .78 1.12h5.83a.83.83 0 0 1 .65 1.36l-8.25 8.5a.42.42 0 0 1-.72-.38l1.6-5.02a.83.83 0 0 0-.78-1.12H3.33Z"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
                <p className="text-caption">{previewText}</p>
              </div>
              {[0, 1, 2].map((i) => (
                <div key={i} className="bg-surface h-10 rounded-xl" />
              ))}
            </div>
          </Card>

          {data.live.length > 0 && (
            <Card className="flex flex-col">
              <h2 className="text-h2 pb-2">{t('bn_live')}</h2>
              {data.live.map((b) => (
                <div key={b.id} className="border-line flex items-start gap-3 border-b py-3 last:border-b-0">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p className="text-body-strong">
                      {typeLabel(b.severity)} · {local(b.text)}
                    </p>
                    <p className="text-caption text-ink-2">
                      {where(b)} · {fill(t('bn_hides_at'), { x: when(b.hide_at) })}
                    </p>
                  </div>
                  <Button kind="danger" busy={busy === b.id} onClick={() => void end(b)}>
                    {t('bn_end')}
                  </Button>
                </div>
              ))}
            </Card>
          )}

          <Card className="flex flex-col">
            <h2 className="text-h2 pb-2">{t('bn_history')}</h2>
            {data.history.length === 0 && <p className="text-caption text-ink-2 py-3">{t('bn_history_empty')}</p>}
            {data.history.map((b) => (
              <div key={b.id} className="border-line flex flex-col gap-0.5 border-b py-3 last:border-b-0">
                <p className="text-body-strong">
                  {typeLabel(b.severity)} · {local(b.text)}
                </p>
                <p className="text-caption text-ink-2">
                  {[
                    new Date(b.created_at).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
                    duration(b.minutes),
                    b.created_by,
                    b.neighbourhood ? local(b.neighbourhood.name) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  )
}
