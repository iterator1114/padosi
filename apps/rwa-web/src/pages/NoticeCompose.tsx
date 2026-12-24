import { useEffect, useRef, useState } from 'react'
import { api, ApiError, putFile } from '../api/client'
import type { Block, NoticePriority, NoticeSaved, NoticeScope, NoticeView, UploadLink } from '../api/types'
import { fill, timeAgo, useI18n, type Key } from '../i18n'
import { navigate, useLocation } from '../router'
import { useColony } from '../session'
import { Button, Chip, ErrorText, Spinner } from '../ui'
import { PRIORITY_KEY } from './Notices'

const MAX_FILES = 5
const MAX_BYTES = 5 * 1024 * 1024
const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png']

type FileItem = { upload_id: string; name: string }
type Form = {
  title: string
  body: string
  priority: NoticePriority
  scope: NoticeScope
  blockIds: string[]
  /** datetime-local value ("2026-12-28T18:00"), '' = stays. */
  showUntil: string
  files: FileItem[]
}
const EMPTY: Form = {
  title: '',
  body: '',
  priority: 'normal',
  scope: 'all',
  blockIds: [],
  showUntil: '',
  files: [],
}

const SCOPES: [NoticeScope, Key][] = [
  ['all', 'aud_all'],
  ['blocks', 'aud_blocks'],
  ['owners', 'aud_owners'],
  ['tenants', 'aud_tenants'],
]
const TEMPLATES: Record<string, [Key, Key]> = {
  water: ['tpl_water_title', 'tpl_water_body'],
  meeting: ['tpl_meeting_title', 'tpl_meeting_body'],
  maintenance: ['tpl_maintenance_title', 'tpl_maintenance_body'],
}

/** "2026-12-28T18:00" for an <input type="datetime-local">, in the browser's time zone. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/** RWA-06 New notice (and editing a draft). A new notice is kept on this device until it is saved. */
export function NoticeCompose({ draftId }: { draftId?: string }) {
  const { t, err, lang, local } = useI18n()
  const { colonyId, dash, reload: reloadDash } = useColony()
  const { query } = useLocation()
  const storeKey = `padosi.rwa.notice-draft.${colonyId}`

  const [form, setForm] = useState<Form | null>(draftId ? null : EMPTY)
  const [savedLocally, setSavedLocally] = useState<string | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  const [reach, setReach] = useState<number | null>(null)
  const [busy, setBusy] = useState<'draft' | 'send' | 'upload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  /** Files already on a saved draft. They stay as they are when the draft is edited here. */
  const [kept, setKept] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const lastAction = useRef<'draft' | 'send'>('send')

  // Start: the saved draft from the server, or this device's copy, or a template.
  useEffect(() => {
    if (draftId) {
      api<NoticeView>('GET', `/notices/${draftId}`)
        .then((n) => {
          if (n.status !== 'draft') return navigate(`/notices?id=${n.id}`)
          setForm({
            title: n.title,
            body: n.body,
            priority: n.priority,
            scope: n.audience.scope,
            blockIds: n.audience.block_ids,
            showUntil: n.expires_at ? toLocalInput(n.expires_at) : '',
            files: [],
          })
          setKept(n.attachments.map((a) => a.name))
        })
        .catch((e) => setError(err(e instanceof ApiError ? e.code : 'NETWORK')))
      return
    }
    const tpl = TEMPLATES[query.get('template') ?? '']
    if (tpl) {
      setForm({ ...EMPTY, title: t(tpl[0]), body: t(tpl[1]) })
      return
    }
    try {
      const kept = JSON.parse(localStorage.getItem(storeKey) ?? 'null') as { form: Form; at: string } | null
      if (kept) {
        setForm({ ...EMPTY, ...kept.form })
        setSavedLocally(kept.at)
      }
    } catch {
      localStorage.removeItem(storeKey)
    }
    // Only when the page opens.
  }, [draftId])

  useEffect(() => {
    api<{ items: Block[] }>('GET', `/neighbourhoods/${colonyId}/blocks`)
      .then((r) => setBlocks(r.items))
      .catch(() => setBlocks([]))
  }, [colonyId])

  // Keep a new notice on this device while it is being written (RWA-S07).
  useEffect(() => {
    if (draftId || !form) return
    const timer = setTimeout(() => {
      if (!form.title && !form.body) return localStorage.removeItem(storeKey)
      const at = new Date().toISOString()
      localStorage.setItem(storeKey, JSON.stringify({ form, at }))
      setSavedLocally(at)
    }, 600)
    return () => clearTimeout(timer)
  }, [form, draftId, storeKey])

  // "Reach": homes in the chosen audience.
  const scope = form?.scope
  const blockKey = form?.blockIds.join(',') ?? ''
  useEffect(() => {
    if (!scope) return
    if (scope === 'blocks' && !blockKey) return setReach(0)
    let live = true
    const q = `scope=${scope}${scope === 'blocks' ? `&block_ids=${blockKey}` : ''}`
    const timer = setTimeout(() => {
      api<{ families: number }>('GET', `/neighbourhoods/${colonyId}/notices/reach?${q}`)
        .then((r) => live && setReach(r.families))
        .catch(() => live && setReach(null))
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [colonyId, scope, blockKey])

  if (!form) {
    return error ? <ErrorText>{error}</ErrorText> : <Spinner />
  }
  const set = (changes: Partial<Form>) => setForm((f) => (f ? { ...f, ...changes } : f))

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return
    setError(null)
    const picked = Array.from(list)
    if (form.files.length + picked.length > MAX_FILES) return setError(t('too_many_files'))
    for (const f of picked) {
      if (!FILE_TYPES.includes(f.type)) return setError(fill(t('file_type'), { x: f.name }))
      if (f.size > MAX_BYTES) return setError(fill(t('file_too_big'), { x: f.name }))
    }
    setBusy('upload')
    try {
      const added: FileItem[] = []
      for (const f of picked) {
        const link = await api<UploadLink>('POST', '/uploads', {
          purpose: 'notice_attachment',
          content_type: f.type,
          size: f.size,
        })
        await putFile(link.upload_url, link.headers, f)
        added.push({ upload_id: link.upload_id, name: f.name.slice(0, 120) })
      }
      set({ files: [...form.files, ...added] })
    } catch (e) {
      setError(err(e instanceof ApiError ? e.code : 'UPLOAD_FAILED'))
    } finally {
      setBusy(null)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const problem = (): string | null => {
    if (form.title.trim().length < 3) return t('need_title')
    if (!form.body.trim()) return t('need_message')
    if (form.scope === 'blocks' && form.blockIds.length === 0) return t('need_block')
    if (form.showUntil && new Date(form.showUntil) <= new Date()) return t('err_show_until')
    return null
  }

  /** Error text for a failed save: the field the server named, else the code. */
  const failure = (e: unknown) => {
    if (!(e instanceof ApiError)) return err('NETWORK')
    if (e.code === 'VALIDATION_FAILED') {
      const path = e.details.issues?.[0]?.path ?? ''
      if (path.startsWith('audience')) return t('err_audience_empty')
      if (path.startsWith('expires_at')) return t('err_show_until')
    }
    if (e.code === 'INVALID_STATE_TRANSITION') return t('err_already_sent')
    return err(e.code)
  }

  const save = async (action: 'draft' | 'send') => {
    const p = problem()
    if (p) return setError(p)
    lastAction.current = action
    setBusy(action)
    setError(null)
    setOffline(false)
    const content = {
      title: form.title.trim(),
      body: form.body.trim(),
      priority: form.priority,
      audience:
        form.scope === 'blocks' ? { scope: 'blocks', block_ids: form.blockIds } : { scope: form.scope },
      expires_at: form.showUntil ? new Date(form.showUntil).toISOString() : null,
    }
    try {
      let saved: NoticeSaved
      if (draftId) {
        await api('PATCH', `/notices/${draftId}`, content)
        saved =
          action === 'send'
            ? await api<NoticeSaved>('POST', `/notices/${draftId}/publish`)
            : { id: draftId, status: 'draft', recipients: 0 }
      } else {
        saved = await api<NoticeSaved>('POST', `/neighbourhoods/${colonyId}/notices`, {
          ...content,
          attachments: form.files,
          draft: action === 'draft',
        })
        localStorage.removeItem(storeKey)
      }
      void reloadDash()
      navigate(`/notices?id=${saved.id}`)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NETWORK') setOffline(true)
      else setError(failure(e))
    } finally {
      setBusy(null)
    }
  }

  const colonyName = `${local(dash?.colony.name)} ${t('rwa_suffix')}`.trim()
  const pill = (active: boolean) =>
    `text-label h-10 cursor-pointer rounded-full px-4 whitespace-nowrap transition-colors ${active ? 'bg-brand text-white' : 'bg-surface border-line text-ink hover:bg-canvas border'}`
  const input =
    'text-body border-line text-ink placeholder:text-ink-2 focus:border-brand w-full rounded-xl border bg-surface px-4 py-3 outline-none transition-colors'

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">{t(draftId ? 'edit_notice' : 'new_notice')}</h1>
        <p className="text-body text-ink-2">
          <button onClick={() => navigate('/notices')} className="text-brand-ink cursor-pointer">
            ← {t('all_notices')}
          </button>
          <span className="max-sm:hidden"> · {t('compose_sub')}</span>
        </p>
      </header>

      {offline && (
        <div
          role="alert"
          className="bg-accent-subtle flex flex-wrap items-center gap-4 rounded-[18px] px-5 py-4"
        >
          <span className="bg-surface text-accent-ink text-label flex size-8 items-center justify-center rounded-full">
            !
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-strong">{t('offline_title')}</p>
            <p className="text-caption text-ink-2">{t('offline_body')}</p>
          </div>
          <Button kind="secondary" onClick={() => void save(lastAction.current)}>
            {t('retry_now')}
          </Button>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,768px)_340px]">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save('send')
          }}
          className="bg-surface border-line flex flex-col gap-4 rounded-[18px] border p-5 md:p-6"
        >
          <label className="flex flex-col gap-2">
            <span className="text-label text-ink-2">{t('f_title')}</span>
            <input
              value={form.title}
              maxLength={120}
              onChange={(e) => set({ title: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-label text-ink-2">{t('f_message')}</span>
            <textarea
              value={form.body}
              maxLength={4000}
              rows={4}
              onChange={(e) => set({ body: e.target.value })}
              className={`${input} resize-y`}
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {kept.map((name) => (
              <span key={name} className="text-caption bg-brand-subtle text-brand-ink rounded-full px-3 py-1">
                📎 {name}
              </span>
            ))}
            {form.files.map((f) => (
              <span
                key={f.upload_id}
                className="text-caption bg-brand-subtle text-brand-ink inline-flex items-center gap-2 rounded-full py-1 pr-2 pl-3"
              >
                📎 {f.name}
                <button
                  type="button"
                  aria-label={fill(t('remove_file'), { x: f.name })}
                  onClick={() => set({ files: form.files.filter((x) => x.upload_id !== f.upload_id) })}
                  className="cursor-pointer leading-none"
                >
                  ✕
                </button>
              </span>
            ))}
            {!draftId && form.files.length < MAX_FILES && (
              <button
                type="button"
                disabled={busy === 'upload'}
                onClick={() => fileInput.current?.click()}
                className="text-label text-brand-ink cursor-pointer disabled:cursor-wait"
              >
                {busy === 'upload' ? t('uploading') : `+ ${t('add_file')}`}
              </button>
            )}
            {!draftId && <span className="text-caption text-ink-2">{t('file_rules')}</span>}
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              className="hidden"
              onChange={(e) => void addFiles(e.target.files)}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-label text-ink-2 pb-2">{t('f_priority')}</legend>
            <div className="flex flex-wrap gap-2">
              {(['normal', 'important', 'urgent'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={form.priority === p}
                  onClick={() => set({ priority: p })}
                  className={pill(form.priority === p)}
                >
                  {t(PRIORITY_KEY[p])}
                </button>
              ))}
            </div>
            {form.priority === 'urgent' && <p className="text-caption text-accent-ink">{t('urgent_hint')}</p>}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-label text-ink-2 pb-2">{t('f_who')}</legend>
            <div className="flex flex-wrap gap-2">
              {SCOPES.map(([s, key]) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={form.scope === s}
                  onClick={() => set({ scope: s })}
                  className={pill(form.scope === s)}
                >
                  {t(key)}
                </button>
              ))}
            </div>
            {form.scope === 'blocks' && (
              <div className="bg-canvas flex flex-col gap-2 rounded-xl p-3">
                <p className="text-caption text-ink-2">{t('pick_block_hint')}</p>
                <div className="flex flex-wrap gap-2">
                  {blocks.map((b) => {
                    const on = form.blockIds.includes(b.id)
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          set({
                            blockIds: on ? form.blockIds.filter((x) => x !== b.id) : [...form.blockIds, b.id],
                          })
                        }
                        className={`text-label h-9 cursor-pointer rounded-full px-3.5 transition-colors ${on ? 'bg-brand-subtle text-brand-ink border-brand border' : 'bg-surface border-line text-ink border'}`}
                      >
                        {on && '✓ '}
                        {local(b.name)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-2">
              <span className="text-label text-ink-2">{t('f_show_until')}</span>
              <input
                type="datetime-local"
                value={form.showUntil}
                min={toLocalInput(new Date().toISOString())}
                onChange={(e) => set({ showUntil: e.target.value })}
                className={input}
              />
              <span className="text-caption text-ink-2">{t('show_until_hint')}</span>
            </label>
            <div className="flex flex-col gap-2">
              <span className="text-label text-ink-2">{t('f_reach')}</span>
              <p className={`${input} bg-canvas`} aria-live="polite">
                {reach === null ? '—' : fill(t('reach_families'), { x: reach })}
              </p>
            </div>
          </div>

          {error && <ErrorText>{error}</ErrorText>}

          <div className="flex flex-wrap items-center justify-end gap-3">
            {!draftId && savedLocally && (
              <p className="text-caption text-success-ink mr-auto">
                {fill(t('local_saved'), { x: timeAgo(savedLocally, lang) })}
              </p>
            )}
            <Button
              type="button"
              kind="outline-brand"
              busy={busy === 'draft'}
              disabled={busy !== null}
              onClick={() => void save('draft')}
            >
              {t('save_draft')}
            </Button>
            <Button type="submit" busy={busy === 'send'} disabled={busy !== null}>
              {t('send_notice')}
            </Button>
          </div>
        </form>

        <Preview form={form} files={[...kept, ...form.files.map((f) => f.name)]} colonyName={colonyName} />
      </div>
    </div>
  )
}

/** The resident's Notices list as it will look (Figma RWA-06, right side). Desktop only. */
function Preview({ form, files, colonyName }: { form: Form; files: string[]; colonyName: string }) {
  const { t } = useI18n()
  const tone = form.priority === 'urgent' ? 'danger' : 'accent'
  return (
    <aside className="hidden flex-col items-center gap-3 xl:flex">
      <p className="text-label text-ink-2">{t('preview_label')}</p>
      <div className="border-line-strong bg-canvas flex h-[560px] w-[300px] flex-col gap-3 overflow-hidden rounded-[36px] border-[6px] px-5 pt-7">
        <p className="text-h2">{t('notices_title')}</p>
        <div className="bg-surface border-line flex flex-col gap-2 rounded-2xl border p-4">
          {form.priority !== 'normal' && (
            <span>
              <Chip tone={tone}>{t(PRIORITY_KEY[form.priority])}</Chip>
            </span>
          )}
          <p className="text-body-strong break-words">{form.title.trim() || t('preview_title')}</p>
          <p className="text-caption text-ink-2 line-clamp-4 break-words whitespace-pre-line">
            {form.body.trim() || t('preview_body')}
          </p>
          {files.map((name, i) => (
            <p key={i} className="text-caption text-brand-ink truncate">
              📎 {name}
            </p>
          ))}
          <p className="text-caption text-ink-2">
            {colonyName} · {t('just_now')}
          </p>
        </div>
        {[70, 48].map((w) => (
          <div key={w} className="bg-surface border-line flex flex-col gap-2 rounded-2xl border p-4">
            <span className="bg-muted h-2 rounded-full" style={{ width: `${w + 20}%` }} />
            <span className="bg-muted h-2 rounded-full" style={{ width: `${w - 10}%` }} />
          </div>
        ))}
      </div>
    </aside>
  )
}
