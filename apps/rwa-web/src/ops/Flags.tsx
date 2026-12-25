import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { FeatureFlag, FlagList, FlagRule, FlagScope } from '../api/types'
import { DecideMessage } from '../decide'
import { fill, useI18n } from '../i18n'
import { Button, Card, ErrorText, Spinner } from '../ui'
import { Field } from './AppConfig'

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

/** "country:IN", "cohort:pilot", "neighbourhood:<id>": one value for the "For" picker. */
type Target = `${FlagScope}:${string}`
const ALL: Target = 'country:IN'
const split = (x: Target) => {
  const i = x.indexOf(':')
  return { scope: x.slice(0, i) as FlagScope, scope_id: x.slice(i + 1) }
}

/** The toggle: on for everyone, or on in at least one colony. */
const isOn = (f: FeatureFlag) => f.reach.on > 0 || f.rules.some((r) => r.scope === 'country' && r.enabled)

type Pending = { key: string; target: Target; enabled: boolean }

/**
 * CON-12 Flags tab. The table, and under it "Turn on … for …?" with a reason, which also shows the
 * flag's rules. "+ New flag" opens a short form above the table.
 */
export function FlagsTab({
  onForbidden,
  adding,
  onAdded,
}: {
  onForbidden: () => void
  adding: boolean
  onAdded: () => void
}) {
  const { t, err, local, locale } = useI18n()
  const [data, setData] = useState<FlagList | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [draft, setDraft] = useState({ key: '', en: '', hi: '' })

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      if (code === 'ROLE_FORBIDDEN') onForbidden()
      if (code === 'INVALID_STATE_TRANSITION') return t('ff_locked_err')
      return e instanceof ApiError && e.details.issues?.[0] ? e.details.issues[0].message : err(code)
    },
    [onForbidden, err, t],
  )

  const load = useCallback(async () => {
    try {
      setData(await api<FlagList>('GET', '/admin/feature-flags'))
    } catch (e) {
      setLoadError(fail(e))
    }
  }, [fail])

  useEffect(() => {
    void load()
  }, [load])

  if (loadError) return <ErrorText>{loadError}</ErrorText>
  if (!data) return <Spinner />

  const targetName = (x: Target, name?: FlagRule['name']) => {
    const { scope, scope_id } = split(x)
    if (scope === 'country') return t('ff_all')
    if (scope === 'cohort') return t(scope_id === 'live' ? 'ff_live' : 'ff_pilot')
    if (scope === 'city') {
      const city = name ?? data.targets.cities.find((c) => c.id === scope_id)?.name
      return fill(t('ff_city'), { x: local(city) || '—' })
    }
    return local(name ?? data.targets.colonies.find((c) => c.id === scope_id)?.name) || '—'
  }
  const ruleTarget = (r: FlagRule): Target => `${r.scope}:${r.scope_id}`

  /** "Who gets it": everyone, everyone except …, the places that are on, or nobody. */
  function who(f: FeatureFlag) {
    if (f.locked) return t('ff_everyone_locked')
    const all = f.rules.find((r) => r.scope === 'country')
    if (all?.enabled) {
      const off = f.rules.filter((r) => r !== all && !r.enabled)
      if (off.length === 0) return t('ff_everyone')
      const names = off.map((r) => targetName(ruleTarget(r), r.name))
      return fill(t('ff_except'), {
        x: names.length > 2 ? `${names[0]} + ${names.length - 1}` : names.join(', '),
      })
    }
    const on = f.rules.filter((r) => r.enabled).map((r) => targetName(ruleTarget(r), r.name))
    if (on.length === 0) return t('ff_nobody')
    if (on.length === 1) return fill(t('ff_only'), { x: on[0]! })
    if (on.length === 2) return on.join(', ')
    return fill(t('ff_more'), { x: on[0]!, n: on.length - 1 })
  }

  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  const last = (f: FeatureFlag) =>
    f.locked
      ? t('ff_locked')
      : f.rules.length === 0
        ? '—'
        : [f.updated_by, day(f.updated_at)].filter(Boolean).join(' · ')

  function open(f: FeatureFlag, enabled = !isOn(f)) {
    if (f.locked) return
    setPending({ key: f.key, target: ALL, enabled })
    setMessage(null)
  }

  async function save(key: string, target: Target, enabled: boolean | null) {
    if (reason.trim().length < 3) {
      setMessage({ ok: false, text: t('ff_need_reason') })
      return
    }
    setBusy(`${target}:${enabled}`)
    setMessage(null)
    try {
      const flag = await api<FeatureFlag>('PUT', '/admin/feature-flags', {
        key,
        ...split(target),
        enabled,
        reason: reason.trim(),
      })
      setData((d) => d && { ...d, data: d.data.map((x) => (x.key === key ? flag : x)) })
      setMessage({ ok: true, text: t('ff_saved') })
      setReason('')
      if (enabled !== null) setPending(null)
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(null)
    }
  }

  async function add() {
    setBusy('add')
    setMessage(null)
    try {
      const flag = await api<FeatureFlag>('POST', '/admin/feature-flags', {
        key: draft.key.trim(),
        description: { en: draft.en.trim(), hi: draft.hi.trim() || undefined },
      })
      setData((d) => d && { ...d, data: [...d.data, flag] })
      setDraft({ key: '', en: '', hi: '' })
      setMessage({ ok: true, text: t('ff_added') })
      onAdded()
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(null)
    }
  }

  const selected = pending && data.data.find((f) => f.key === pending.key)
  const keyOk = /^[a-z][a-z0-9_]{1,40}$/.test(draft.key.trim())

  return (
    <div className="flex flex-col gap-5">
      {adding && (
        <Card className="flex flex-col gap-4 md:p-6">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t('ff_key')} help={t('ff_key_help')}>
              <input
                maxLength={41}
                value={draft.key}
                onChange={(e) => setDraft({ ...draft, key: e.target.value.toLowerCase() })}
                className={`${input} font-mono`}
              />
            </Field>
            <Field label={t('ff_desc_en')}>
              <input
                maxLength={80}
                value={draft.en}
                onChange={(e) => setDraft({ ...draft, en: e.target.value })}
                className={input}
              />
            </Field>
            <Field label={t('ff_desc_hi')}>
              <input
                maxLength={80}
                value={draft.hi}
                onChange={(e) => setDraft({ ...draft, hi: e.target.value })}
                className={input}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-3">
            <Button kind="secondary" onClick={onAdded}>
              {t('cancel')}
            </Button>
            <Button
              busy={busy === 'add'}
              disabled={!keyOk || draft.en.trim().length < 3}
              onClick={() => void add()}
            >
              {t('ff_add')}
            </Button>
          </div>
        </Card>
      )}

      <Card className="overflow-x-auto p-0 md:p-0">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="bg-canvas text-caption text-ink-2">
              <th className="px-4 py-3 font-normal">{t('ff_col_flag')}</th>
              <th className="px-4 py-3 font-normal">{t('ff_col_who')}</th>
              <th className="px-4 py-3 font-normal">{t('ff_col_rollout')}</th>
              <th className="px-4 py-3 font-normal">{t('ff_col_last')}</th>
              <th className="px-4 py-3 text-right font-normal">{t('ff_col_on')}</th>
            </tr>
          </thead>
          <tbody>
            {data.data.length === 0 && (
              <tr>
                <td colSpan={5} className="text-body text-ink-2 px-4 py-6">
                  {t('ff_empty')}
                </td>
              </tr>
            )}
            {data.data.map((f) => {
              const on = isOn(f)
              const pct = f.reach.of ? Math.round((f.reach.on / f.reach.of) * 100) : 0
              return (
                <tr
                  key={f.key}
                  onClick={() => open(f)}
                  className={`border-line border-t transition-colors ${f.locked ? '' : 'hover:bg-canvas cursor-pointer'} ${
                    pending?.key === f.key ? 'bg-brand-subtle/50' : ''
                  }`}
                >
                  <td className="px-4 py-3">
                    <p className="text-body-strong font-mono">{f.key}</p>
                    <p className="text-caption text-ink-2">{local(f.description)}</p>
                  </td>
                  <td className="text-body px-4 py-3">{who(f)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="bg-line h-1.5 w-24 overflow-hidden rounded-full">
                        <div
                          className={`h-full rounded-full ${pct === 100 ? 'bg-success' : 'bg-brand'}`}
                          style={{ width: `${Math.max(pct, pct > 0 ? 4 : 2)}%` }}
                        />
                      </div>
                      <span className="text-caption text-ink-2 whitespace-nowrap">
                        {pct === 100 || pct === 0 ? `${pct}%` : `${f.reach.on} / ${f.reach.of}`}
                      </span>
                    </div>
                  </td>
                  <td className="text-caption text-ink-2 px-4 py-3 whitespace-nowrap">{last(f)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={f.key}
                      disabled={f.locked}
                      onClick={(e) => {
                        e.stopPropagation()
                        open(f, !on)
                      }}
                      className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition-colors ${
                        on ? 'bg-brand' : 'bg-line-strong'
                      } ${f.locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <span
                        className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`}
                      />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>

      <DecideMessage message={message} />

      {pending && selected && (
        <Card className="border-accent flex flex-col gap-4 border-2 md:p-6">
          <h2 className="text-body-strong flex items-center gap-2">
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden
              className="text-accent-ink"
            >
              <path
                d="M10 2.5 3.75 5v4.58c0 3.9 2.67 7.27 6.25 7.92 3.58-.65 6.25-4.02 6.25-7.92V5L10 2.5Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            {fill(t(pending.enabled ? 'ff_turn_on' : 'ff_turn_off'), {
              k: pending.key,
              x: targetName(pending.target),
            })}
          </h2>
          <div role="radiogroup" className="flex gap-2">
            {[true, false].map((v) => (
              <button
                key={String(v)}
                type="button"
                role="radio"
                aria-checked={pending.enabled === v}
                onClick={() => setPending({ ...pending, enabled: v })}
                className={`text-label cursor-pointer rounded-full border px-3.5 py-1.5 transition-colors ${
                  pending.enabled === v
                    ? 'bg-brand border-brand text-white'
                    : 'border-line-strong bg-surface text-ink hover:bg-canvas'
                }`}
              >
                {t(v ? 'ff_on_btn' : 'ff_off_btn')}
              </button>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
            <Field label={t('ff_for')}>
              <select
                value={pending.target}
                onChange={(e) => setPending({ ...pending, target: e.target.value as Target })}
                className={`${input} cursor-pointer`}
              >
                <option value={ALL}>{t('ff_all')}</option>
                {data.targets.cohorts.map((c) => (
                  <option key={c} value={`cohort:${c}`}>
                    {t(c === 'live' ? 'ff_live' : 'ff_pilot')}
                  </option>
                ))}
                {data.targets.cities.map((c) => (
                  <option key={c.id} value={`city:${c.id}`}>
                    {fill(t('ff_city'), { x: local(c.name) })}
                  </option>
                ))}
                {data.targets.colonies.map((c) => (
                  <option key={c.id} value={`neighbourhood:${c.id}`}>
                    {local(c.name)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('ff_reason')} help={t('ff_reason_help')}>
              <input
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={input}
              />
            </Field>
          </div>

          {selected.rules.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-label text-ink-2">{t('ff_rules')}</span>
              <ul className="flex flex-wrap gap-2">
                {selected.rules.map((r) => {
                  const x = ruleTarget(r)
                  return (
                    <li
                      key={x}
                      className={`text-caption flex items-center gap-2 rounded-full px-3 py-1 ${
                        r.enabled ? 'bg-success-subtle text-success-ink' : 'bg-muted text-ink-2'
                      }`}
                    >
                      {targetName(x, r.name)}: {t(r.enabled ? 'ff_rule_on' : 'ff_rule_off')}
                      {r.scope !== 'country' && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void save(selected.key, x, null)}
                          className="cursor-pointer underline"
                        >
                          {t('ff_remove')}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
              <span className="text-caption text-ink-2">{t('ff_rules_help')}</span>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3">
            <Button kind="secondary" onClick={() => setPending(null)}>
              {t('cancel')}
            </Button>
            <Button
              kind={pending.enabled ? 'primary' : 'danger'}
              busy={busy === `${pending.target}:${pending.enabled}`}
              onClick={() => void save(selected.key, pending.target, pending.enabled)}
            >
              {t(pending.enabled ? 'ff_on_btn' : 'ff_off_btn')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}
