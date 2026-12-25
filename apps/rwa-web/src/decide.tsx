import { useState } from 'react'
import { api, ApiError } from './api/client'
import type { DecideResult } from './api/types'
import { useI18n } from './i18n'
import { useColony } from './session'
import { Button, ErrorText } from './ui'

/**
 * Approve or reject join requests (POST /v1/neighbourhoods/{id}/memberships/decide).
 * Used by the Dashboard list and the Approvals page. Refreshes the sidebar badge afterwards.
 */
export function useDecide(onDone: (ids: string[], result: DecideResult) => void) {
  const { colonyId, reload } = useColony()
  const { t, err } = useI18n()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function decide(
    ids: string[],
    decision: 'approve' | 'reject',
    reason?: string,
    busyKey = ids.join(),
  ) {
    setBusy(busyKey)
    setMessage(null)
    try {
      const result = await api<DecideResult>('POST', `/neighbourhoods/${colonyId}/memberships/decide`, {
        ids,
        decision,
        ...(reason ? { reason } : {}),
      })
      const parts: string[] = []
      if (result.updated)
        parts.push(`${t(decision === 'approve' ? 'approved_n' : 'rejected_n')}: ${result.updated}`)
      if (result.failed.length) parts.push(`${t('already_decided')}: ${result.failed.length}`)
      setMessage({ ok: result.failed.length === 0, text: parts.join(' · ') })
      onDone(ids, result)
      void reload()
      return true
    } catch (e) {
      setMessage({ ok: false, text: err(e instanceof ApiError ? e.code : 'NETWORK') })
      return false
    } finally {
      setBusy(null)
    }
  }

  return { decide, busy, message, clearMessage: () => setMessage(null) }
}

/** Banner after a decision: green when everything went through. */
export function DecideMessage({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null
  if (!message.ok) return <ErrorText>{message.text}</ErrorText>
  return (
    <p role="status" className="text-caption bg-success-subtle text-success-ink rounded-[10px] px-3 py-2">
      {message.text}
    </p>
  )
}

/** "Reject with reason" dialog. The backend needs a reason for every rejection; the resident sees it. */
export function RejectDialog({
  count,
  busy,
  onCancel,
  onReject,
  title,
  help,
  placeholder,
  submitLabel,
  danger,
}: {
  count: number
  busy: boolean
  onCancel: () => void
  onReject: (reason: string) => void
  /** Defaults are for rejecting a resident; "Ask for another document" passes its own words. */
  title?: string
  help?: string
  placeholder?: string
  submitLabel?: string
  /** Red submit button even with a custom label ("Remove from colony"). */
  danger?: boolean
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  const ok = reason.trim().length >= 3
  return (
    <div
      className="bg-scrim fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onReject(reason.trim())
        }}
        className="bg-surface shadow-drawer flex w-full flex-col gap-4 rounded-t-3xl p-6 sm:w-[440px] sm:rounded-3xl sm:p-7"
      >
        <h2 id="reject-title" className="text-h2">
          {title ?? t('reject_title')}
          {count > 1 && ` (${count})`}
        </h2>
        <label className="flex flex-col gap-2">
          <span className="text-caption text-ink-2">{help ?? t('reject_help')}</span>
          <textarea
            autoFocus
            rows={3}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={placeholder ?? t('reject_placeholder')}
            className="border-line-strong focus:border-brand text-body resize-none rounded-xl border-[1.5px] px-3.5 py-2.5 outline-none"
          />
        </label>
        <div className="flex justify-end gap-3">
          <Button type="button" kind="secondary" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            kind={submitLabel && !danger ? 'primary' : 'danger'}
            busy={busy}
            disabled={!ok}
          >
            {submitLabel ?? t('reject')}
          </Button>
        </div>
      </form>
    </div>
  )
}
