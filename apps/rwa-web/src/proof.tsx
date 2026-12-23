import { useState, type MouseEvent } from 'react'
import { api, ApiError } from './api/client'
import type { DocType, DocumentDecideResult, DocumentView, MemberRow, Method } from './api/types'
import { RejectDialog } from './decide'
import { useI18n, type Key } from './i18n'
import { useColony } from './session'
import { Button, ErrorText, Spinner } from './ui'

/** How the resident asked to be verified, when there is no document waiting. */
export const methodKey: Record<Method, Key> = {
  vouch: 'asked_neighbours',
  rwa_approval: 'asked_rwa',
  // Picked "document" earlier, but nothing is waiting now (it was rejected): a new one may come.
  document: 'waiting_document',
}

const docKey: Record<DocType, Key> = {
  electricity_bill: 'doc_electricity_bill',
  rent_agreement: 'doc_rent_agreement',
  id_with_address: 'doc_id_with_address',
}

export const docLabel = (d: DocType, t: (k: Key) => string) => t(docKey[d])

/** A 5-minute link to a resident's document. Every call is in the audit log: only call on a click. */
function useDocumentLink() {
  const { colonyId } = useColony()
  return (documentId: string) =>
    api<DocumentView>('GET', `/neighbourhoods/${colonyId}/verification-documents/${documentId}`)
}

/** Proof column: "Electricity bill ↗" opens the document in a new tab; otherwise how they asked. */
export function Proof({ m }: { m: MemberRow }) {
  const { t, err } = useI18n()
  const link = useDocumentLink()
  const [error, setError] = useState<string | null>(null)

  if (m.document) {
    const doc = m.document
    const open = async (e: MouseEvent) => {
      e.stopPropagation()
      setError(null)
      // Open the tab inside the click so the browser does not block it, then point it at the link.
      const tab = window.open('', '_blank')
      try {
        const view = await link(doc.id)
        if (!tab) return setError('POPUP_BLOCKED')
        tab.opener = null
        tab.location.href = view.url
      } catch (x) {
        tab?.close()
        setError(x instanceof ApiError ? x.code : 'NETWORK')
      }
    }
    return (
      <span className="inline-flex flex-col">
        <button
          type="button"
          onClick={(e) => void open(e)}
          className="text-brand-ink cursor-pointer text-left font-medium underline-offset-2 hover:underline"
        >
          {docLabel(doc.doc_type, t)} ↗
        </button>
        {error && (
          <span className="text-danger">{error === 'POPUP_BLOCKED' ? t('popup_blocked') : err(error)}</span>
        )}
      </span>
    )
  }
  if (m.requested_method === 'vouch') {
    return (
      <span>
        {t('asked_neighbours')} · {m.vouch_count}/2
      </span>
    )
  }
  if (m.requested_method) return <span>{t(methodKey[m.requested_method])}</span>
  return <span>{t('not_chosen')}</span>
}

/**
 * The document part of the details panel: preview, what to check, and the two decisions.
 * Approve verifies the resident; "Ask for another document" keeps them waiting with a reason.
 */
export function DocumentReview({
  m,
  onDecided,
}: {
  m: MemberRow & { document: NonNullable<MemberRow['document']> }
  onDecided: (membershipId: string, result: DocumentDecideResult, message: string) => void
}) {
  const { t, err } = useI18n()
  const { colonyId, reload } = useColony()
  const link = useDocumentLink()
  const [view, setView] = useState<DocumentView | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function show() {
    setLoading(true)
    setError(null)
    try {
      setView(await link(m.document.id))
    } catch (x) {
      setError(x instanceof ApiError ? x.code : 'NETWORK')
    } finally {
      setLoading(false)
    }
  }

  async function decide(decision: 'approve' | 'reject', reason?: string) {
    setBusy(decision)
    setError(null)
    try {
      const result = await api<DocumentDecideResult>(
        'POST',
        `/neighbourhoods/${colonyId}/verification-documents/${m.document.id}/decide`,
        { decision, ...(reason ? { reason } : {}) },
      )
      setAsking(false)
      onDecided(m.id, result, t(decision === 'approve' ? 'document_approved' : 'document_rejected'))
      void reload()
    } catch (x) {
      setError(x instanceof ApiError ? x.code : 'NETWORK')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-label text-ink-2">{t('proof')}</h3>
        <p className="text-body-strong">{docLabel(m.document.doc_type, t)}</p>
      </div>

      {view ? (
        <div className="flex flex-col gap-2">
          {view.content_type === 'application/pdf' ? (
            <iframe
              src={view.url}
              title={docLabel(view.doc_type, t)}
              className="border-line h-[360px] w-full rounded-xl border"
            />
          ) : (
            <img
              src={view.url}
              alt={docLabel(view.doc_type, t)}
              className="border-line bg-muted max-h-[360px] w-full rounded-xl border object-contain"
            />
          )}
          <a
            href={view.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-label text-brand-ink underline-offset-2 hover:underline"
          >
            {t('open_new_tab')} ↗
          </a>
          <p className="text-caption text-ink-2">{t('doc_link_note')}</p>
        </div>
      ) : (
        <Button kind="secondary" full busy={loading} onClick={() => void show()}>
          {t('view_document')}
        </Button>
      )}
      {loading && !view && <Spinner />}

      <ul className="text-label flex list-disc flex-col gap-1 pl-5">
        <li>{t('check_name')}</li>
        <li>{t('check_address')}</li>
        <li>{t('check_recent')}</li>
      </ul>

      {error && <ErrorText>{err(error)}</ErrorText>}

      <Button full busy={busy === 'approve'} disabled={busy !== null} onClick={() => void decide('approve')}>
        {t('approve_document')}
      </Button>
      <Button full kind="secondary" disabled={busy !== null} onClick={() => setAsking(true)}>
        {t('ask_another')}
      </Button>

      {asking && (
        <RejectDialog
          count={1}
          busy={busy === 'reject'}
          title={t('ask_another')}
          help={t('ask_another_help')}
          placeholder={t('ask_another_placeholder')}
          submitLabel={t('send')}
          onCancel={() => setAsking(false)}
          onReject={(reason) => void decide('reject', reason)}
        />
      )}
    </section>
  )
}
