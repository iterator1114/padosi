import { useCallback, useState } from 'react'
import { useI18n } from '../i18n'
import { navigate } from '../router'
import { useSession } from '../session'
import { AppIcon, Button } from '../ui'
import { OpsShell } from './OpsShell'
import { VerificationQueue } from './VerificationQueue'

/** /ops: the Padosi team console. The backend decides who is on the team (ROLE_FORBIDDEN otherwise). */
export function OpsApp() {
  const [count, setCount] = useState<number | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const onForbidden = useCallback(() => setForbidden(true), [])
  if (forbidden) return <NotStaff />
  return (
    <OpsShell count={count}>
      <VerificationQueue onCount={setCount} onForbidden={onForbidden} />
    </OpsShell>
  )
}

/** Signed in, but not on the Padosi team (GET /v1/me → is_staff false, or the queue said ROLE_FORBIDDEN). */
export function NotStaff() {
  const { t } = useI18n()
  const { state, logout } = useSession()
  const rwa = state.kind === 'ready' && state.colonyId !== null
  return (
    <div className="flex h-full items-center justify-center p-4 sm:p-8">
      <div className="bg-surface border-line shadow-card flex w-full max-w-[440px] flex-col items-start gap-4 rounded-3xl border p-6 sm:p-9">
        <AppIcon />
        <h1 className="text-h1">{t('ops_not_staff_title')}</h1>
        <p className="text-body text-ink-2">{t('ops_not_staff_body')}</p>
        <div className="flex flex-wrap gap-3">
          {rwa && (
            <Button kind="secondary" onClick={() => navigate('/')}>
              {t('go_dashboard')}
            </Button>
          )}
          <Button kind="secondary" onClick={() => void logout()}>
            {t('log_out')}
          </Button>
        </div>
      </div>
    </div>
  )
}
