import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api/client'
import type { AppConfig, BannerSeverity, LocalText } from '../api/types'
import { DecideMessage } from '../decide'
import { fill, useI18n } from '../i18n'
import { Button, Card, Checkbox, ErrorText, Spinner } from '../ui'

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/
const MAX_WHATS_NEW = 5

type Form = {
  min: string
  recommended: string
  sizeMb: string
  whatsNew: LocalText[]
  bannerOn: boolean
  severity: BannerSeverity
  banner: LocalText
  grievanceOn: boolean
  gName: string
  gEmail: string
  gDays: string
}

const toForm = (c: AppConfig): Form => ({
  min: c.min_supported_version,
  recommended: c.recommended_version,
  sizeMb: c.update.size_mb === null ? '' : String(c.update.size_mb),
  whatsNew: c.update.whats_new,
  bannerOn: c.banner !== null,
  severity: c.banner?.severity ?? 'info',
  banner: c.banner?.text ?? { en: '', hi: '' },
  grievanceOn: c.grievance !== null,
  gName: c.grievance?.name ?? '',
  gEmail: c.grievance?.email ?? '',
  gDays: String(c.grievance?.reply_days ?? 7),
})

/** "1.10.0" > "1.9.0". */
const newer = (a: string, b: string) => {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/**
 * Padosi team: what every app gets at start-up (GET /v1/config). Force update (RES-27a), the
 * incident banner (CON-14) and the Grievance Officer card (RES-26).
 */
export function AppConfigPage({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, locale } = useI18n()
  const [saved, setSaved] = useState<AppConfig | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      return e instanceof ApiError && e.details.issues?.[0] ? e.details.issues[0].message : err(code)
    },
    [onForbidden, err],
  )

  useEffect(() => {
    api<AppConfig>('GET', '/admin/config')
      .then((c) => {
        setSaved(c)
        setForm(toForm(c))
      })
      .catch((e) => setLoadError(fail(e)))
  }, [fail])

  if (loadError) return <ErrorText>{loadError}</ErrorText>
  if (!form || !saved) return <Spinner />
  const set = (p: Partial<Form>) => setForm({ ...form, ...p })

  const problem = (() => {
    if (!VERSION.test(form.min) || !VERSION.test(form.recommended)) return t('cfg_bad_version')
    if (newer(form.min, form.recommended)) return t('cfg_recommended_below')
    if (form.bannerOn && !form.banner.en.trim()) return t('cfg_need_banner')
    if (form.grievanceOn && (!form.gName.trim() || !form.gEmail.includes('@'))) return t('cfg_need_grievance')
    return null
  })()

  async function save() {
    if (!form || !saved || problem) return
    if (newer(form.min, saved.min_supported_version) && !confirm(fill(t('cfg_confirm_min'), { x: form.min })))
      return
    setBusy(true)
    setMessage(null)
    try {
      const size = parseInt(form.sizeMb, 10)
      const c = await api<AppConfig>('PATCH', '/admin/config', {
        min_supported_version: form.min,
        recommended_version: form.recommended,
        update: {
          size_mb: Number.isFinite(size) && size > 0 ? size : null,
          whats_new: form.whatsNew
            .filter((x) => x.en.trim())
            .map((x) => ({ en: x.en.trim(), hi: x.hi?.trim() || undefined })),
        },
        banner: form.bannerOn
          ? {
              severity: form.severity,
              text: { en: form.banner.en.trim(), hi: form.banner.hi?.trim() || undefined },
            }
          : null,
        grievance: form.grievanceOn
          ? {
              name: form.gName.trim(),
              email: form.gEmail.trim(),
              reply_days: Math.min(30, Math.max(1, parseInt(form.gDays, 10) || 7)),
            }
          : null,
      })
      setSaved(c)
      setForm(toForm(c))
      setMessage({ ok: true, text: t('cfg_saved') })
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(false)
    }
  }

  const when = new Date(saved.updated_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="flex max-w-[860px] flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('cfg_title')}</h1>
        <p className="text-body text-ink-2">{t('cfg_sub')}</p>
        <p className="text-caption text-ink-2">
          {fill(t('cfg_last_saved'), { x: saved.updated_by ? `${when} · ${saved.updated_by}` : when })}
        </p>
      </header>

      <Section title={t('cfg_versions')} help={t('cfg_versions_help')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('cfg_min')} help={t('cfg_min_help')}>
            <input value={form.min} onChange={(e) => set({ min: e.target.value.trim() })} className={input} />
          </Field>
          <Field label={t('cfg_recommended')} help={t('cfg_recommended_help')}>
            <input
              value={form.recommended}
              onChange={(e) => set({ recommended: e.target.value.trim() })}
              className={input}
            />
          </Field>
          <Field label={t('cfg_size')} help={t('cfg_size_help')}>
            <input
              inputMode="numeric"
              value={form.sizeMb}
              onChange={(e) => set({ sizeMb: e.target.value.replace(/\D/g, '').slice(0, 3) })}
              className={input}
            />
          </Field>
        </div>
        <p className="text-label text-ink-2">{fill(t('cfg_whats_new'), { x: form.recommended })}</p>
        {form.whatsNew.map((line, i) => (
          <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              aria-label={`${t('cfg_whats_new_line')} ${i + 1} (English)`}
              placeholder="Pay bills with UPI, no fee"
              maxLength={80}
              value={line.en}
              onChange={(e) =>
                set({ whatsNew: form.whatsNew.map((x, j) => (j === i ? { ...x, en: e.target.value } : x)) })
              }
              className={input}
            />
            <input
              aria-label={`${t('cfg_whats_new_line')} ${i + 1} (हिंदी)`}
              placeholder="बिना शुल्क UPI से बिल भरें"
              maxLength={80}
              value={line.hi ?? ''}
              onChange={(e) =>
                set({ whatsNew: form.whatsNew.map((x, j) => (j === i ? { ...x, hi: e.target.value } : x)) })
              }
              className={input}
            />
            <Button
              kind="secondary"
              aria-label={t('cfg_remove_line')}
              onClick={() => set({ whatsNew: form.whatsNew.filter((_, j) => j !== i) })}
            >
              ✕
            </Button>
          </div>
        ))}
        {form.whatsNew.length < MAX_WHATS_NEW && (
          <div>
            <Button
              kind="secondary"
              onClick={() => set({ whatsNew: [...form.whatsNew, { en: '', hi: '' }] })}
            >
              + {t('cfg_add_line')}
            </Button>
          </div>
        )}
      </Section>

      <Section title={t('cfg_banner')} help={t('cfg_banner_help')}>
        <Toggle
          on={form.bannerOn}
          label={t('cfg_banner_on')}
          change={() => set({ bannerOn: !form.bannerOn })}
        />
        {form.bannerOn && (
          <>
            <Field label={t('cfg_severity')}>
              <select
                value={form.severity}
                onChange={(e) => set({ severity: e.target.value as BannerSeverity })}
                className={`${input} cursor-pointer sm:max-w-[280px]`}
              >
                <option value="info">{t('cfg_sev_info')}</option>
                <option value="warn">{t('cfg_sev_warn')}</option>
                <option value="critical">{t('cfg_sev_critical')}</option>
              </select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('cfg_text_en')}>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={form.banner.en}
                  onChange={(e) => set({ banner: { ...form.banner, en: e.target.value } })}
                  className={input}
                />
              </Field>
              <Field label={t('cfg_text_hi')}>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={form.banner.hi ?? ''}
                  onChange={(e) => set({ banner: { ...form.banner, hi: e.target.value } })}
                  className={input}
                />
              </Field>
            </div>
          </>
        )}
      </Section>

      <Section title={t('cfg_grievance')} help={t('cfg_grievance_help')}>
        <Toggle
          on={form.grievanceOn}
          label={t('cfg_grievance_on')}
          change={() => set({ grievanceOn: !form.grievanceOn })}
        />
        {form.grievanceOn && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('cfg_g_name')}>
              <input
                maxLength={60}
                value={form.gName}
                onChange={(e) => set({ gName: e.target.value })}
                className={input}
              />
            </Field>
            <Field label={t('cfg_g_email')}>
              <input
                type="email"
                maxLength={120}
                value={form.gEmail}
                onChange={(e) => set({ gEmail: e.target.value })}
                className={input}
              />
            </Field>
            <Field label={t('cfg_g_days')}>
              <input
                inputMode="numeric"
                value={form.gDays}
                onChange={(e) => set({ gDays: e.target.value.replace(/\D/g, '').slice(0, 2) })}
                className={input}
              />
            </Field>
          </div>
        )}
      </Section>

      {Object.keys(saved.flags).length > 0 && (
        <Section title={t('cfg_flags')} help={t('cfg_flags_help')}>
          <ul className="text-body flex flex-col gap-1">
            {Object.entries(saved.flags).map(([k, v]) => (
              <li key={k}>
                <code>{k}</code>: {String(v)}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="flex flex-col gap-3">
        {problem && <ErrorText>{problem}</ErrorText>}
        <DecideMessage message={message} />
        <div className="flex gap-3">
          <Button busy={busy} disabled={problem !== null} onClick={() => void save()}>
            {t('cfg_save')}
          </Button>
          <Button kind="secondary" disabled={busy} onClick={() => setForm(toForm(saved))}>
            {t('cfg_reset')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function Toggle({ on, label, change }: { on: boolean; label: string; change: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <Checkbox checked={on} onChange={change} label={label} />
      <span className="text-body text-ink cursor-pointer" onClick={change}>
        {label}
      </span>
    </div>
  )
}

function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-4 p-5 md:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-h2">{title}</h2>
        <p className="text-caption text-ink-2">{help}</p>
      </div>
      {children}
    </Card>
  )
}

export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-label text-ink-2">{label}</span>
      {children}
      {help && <span className="text-caption text-ink-2">{help}</span>}
    </label>
  )
}
