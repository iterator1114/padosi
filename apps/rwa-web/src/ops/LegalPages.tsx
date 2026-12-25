import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { AdminLegal, AdminLegalPage, LegalPageName, PublishResult } from '../api/types'
import { DecideMessage } from '../decide'
import { fill, useI18n, type Key } from '../i18n'
import { Button, Card, Chip, ErrorText, Spinner } from '../ui'
import { Field } from './AppConfig'

const input =
  'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'
const PAGES: { page: LegalPageName; label: Key }[] = [
  { page: 'guidelines', label: 'legal_guidelines' },
  { page: 'privacy', label: 'legal_privacy' },
  { page: 'terms', label: 'legal_terms' },
]

type Draft = { titleEn: string; titleHi: string; bodyEn: string; bodyHi: string; note: string }
const toDraft = (p: AdminLegalPage): Draft => ({
  titleEn: p.title?.en ?? '',
  titleHi: p.title?.hi ?? '',
  bodyEn: p.body?.en ?? '',
  bodyHi: p.body?.hi ?? '',
  note: '',
})
const same = (d: Draft, p: AdminLegalPage) => {
  const o = toDraft(p)
  return d.titleEn === o.titleEn && d.titleHi === o.titleHi && d.bodyEn === o.bodyEn && d.bodyHi === o.bodyHi
}

/**
 * Padosi team: Guidelines, Privacy and Terms (RES-26). Every publish is a new version; publishing
 * Terms or Privacy asks every user to accept again (consent log, RES-46).
 */
export function LegalPagesEditor({ onForbidden }: { onForbidden: () => void }) {
  const { t, err, locale } = useI18n()
  const [data, setData] = useState<AdminLegal | null>(null)
  const [tab, setTab] = useState<LegalPageName>('guidelines')
  const [drafts, setDrafts] = useState<Partial<Record<LegalPageName, Draft>>>({})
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

  const load = useCallback(async () => {
    try {
      const d = await api<AdminLegal>('GET', '/admin/legal')
      setData(d)
      setDrafts(Object.fromEntries(d.pages.map((p) => [p.page, toDraft(p)])))
    } catch (e) {
      setLoadError(fail(e))
    }
  }, [fail])

  useEffect(() => void load(), [load])

  if (loadError) return <ErrorText>{loadError}</ErrorText>
  if (!data) return <Spinner />
  const current = data.pages.find((p) => p.page === tab)!
  const draft = drafts[tab] ?? toDraft(current)
  const set = (p: Partial<Draft>) => setDrafts({ ...drafts, [tab]: { ...draft, ...p } })
  const label = t(PAGES.find((p) => p.page === tab)!.label)
  const empty = !draft.titleEn.trim() || !draft.bodyEn.trim()
  const unchanged = current.version > 0 && same(draft, current)

  async function publish() {
    const ask = tab === 'guidelines' ? t('legal_confirm') : t('legal_confirm_terms')
    if (!confirm(fill(ask, { x: label }))) return
    setBusy(true)
    setMessage(null)
    try {
      const r = await api<PublishResult>('POST', `/admin/legal/${tab}`, {
        title: { en: draft.titleEn.trim(), hi: draft.titleHi.trim() || undefined },
        body: { en: draft.bodyEn, hi: draft.bodyHi.trim() ? draft.bodyHi : undefined },
        note: draft.note.trim() || undefined,
      })
      setMessage({ ok: true, text: fill(t('legal_published'), { x: `${label} v${r.version}` }) })
      await load()
    } catch (e) {
      setMessage({ ok: false, text: fail(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex max-w-[960px] flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t('legal_title')}</h1>
        <p className="text-body text-ink-2">{t('legal_sub')}</p>
        <p className="text-caption text-ink-2">{fill(t('legal_terms_version'), { x: data.terms_version })}</p>
      </header>

      <div role="tablist" className="bg-muted flex w-fit rounded-full p-1">
        {PAGES.map((p) => {
          const v = data.pages.find((x) => x.page === p.page)!.version
          return (
            <button
              key={p.page}
              role="tab"
              aria-selected={tab === p.page}
              onClick={() => {
                setTab(p.page)
                setMessage(null)
              }}
              className={`text-label cursor-pointer rounded-full px-4 py-1.5 ${tab === p.page ? 'bg-surface text-ink' : 'text-ink-2'}`}
            >
              {t(p.label)} {v > 0 ? `v${v}` : ''}
            </button>
          )
        })}
      </div>

      <Card className="flex flex-col gap-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          {current.version === 0 ? (
            <Chip tone="danger">{t('legal_not_published')}</Chip>
          ) : (
            <>
              <Chip tone="success">v{current.version}</Chip>
              <span className="text-caption text-ink-2">
                {fill(t('legal_published_on'), {
                  x: [
                    new Date(current.published_at!).toLocaleString(locale, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }),
                    current.published_by,
                    current.note,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })}
              </span>
            </>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('legal_title_en')}>
            <input
              maxLength={80}
              value={draft.titleEn}
              onChange={(e) => set({ titleEn: e.target.value })}
              className={input}
            />
          </Field>
          <Field label={t('legal_title_hi')}>
            <input
              maxLength={80}
              value={draft.titleHi}
              onChange={(e) => set({ titleHi: e.target.value })}
              className={input}
            />
          </Field>
        </div>
        <p className="text-caption bg-canvas text-ink-2 rounded-[10px] px-3 py-2">{t('legal_format')}</p>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label={t('legal_body_en')}>
            <textarea
              rows={16}
              maxLength={50_000}
              value={draft.bodyEn}
              onChange={(e) => set({ bodyEn: e.target.value })}
              className={`${input} font-mono text-[13px]`}
            />
          </Field>
          <Field label={t('legal_body_hi')} help={t('legal_body_hi_help')}>
            <textarea
              rows={16}
              maxLength={50_000}
              value={draft.bodyHi}
              onChange={(e) => set({ bodyHi: e.target.value })}
              className={`${input} font-mono text-[13px]`}
            />
          </Field>
        </div>
        <Field label={t('legal_note')}>
          <input
            maxLength={200}
            placeholder={t('legal_note_placeholder')}
            value={draft.note}
            onChange={(e) => set({ note: e.target.value })}
            className={input}
          />
        </Field>
        {tab !== 'guidelines' && <p className="text-caption text-accent-ink">{t('legal_terms_warning')}</p>}
        <DecideMessage message={message} />
        <div className="flex flex-wrap gap-3">
          <Button busy={busy} disabled={empty || unchanged} onClick={() => void publish()}>
            {fill(t('legal_publish'), { x: `v${current.version + 1}` })}
          </Button>
          <Button
            kind="secondary"
            disabled={busy}
            onClick={() => setDrafts({ ...drafts, [tab]: toDraft(current) })}
          >
            {t('cfg_reset')}
          </Button>
        </div>
      </Card>
    </div>
  )
}
