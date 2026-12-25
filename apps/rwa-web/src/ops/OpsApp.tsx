import { useCallback, useState } from 'react'
import { useI18n } from '../i18n'
import { navigate, useLocation } from '../router'
import { useSession } from '../session'
import { AppIcon, Button } from '../ui'
import { ClaimsQueue } from './ClaimsQueue'
import { LegalPagesEditor } from './LegalPages'
import { StaffGate } from './Mfa'
import { OPS_CLAIMS, OPS_LEGAL, OPS_SYSTEM, OPS_USERS, OPS_VERIFICATION, OpsShell } from './OpsShell'
import { SystemPage } from './System'
import { UsersPage } from './Users'
import { VerificationQueue } from './VerificationQueue'

/**
 * /ops: the Padosi team console. The backend decides who is on the team (ROLE_FORBIDDEN otherwise),
 * and every page waits for the authenticator code of this login (StaffGate, Figma CON-01).
 */
export function OpsApp() {
  const { path } = useLocation()
  const [counts, setCounts] = useState<Record<string, number | null>>({})
  const [forbidden, setForbidden] = useState(false)
  const onForbidden = useCallback(() => setForbidden(true), [])
  const countFor = useCallback(
    (page: string) => (n: number) => setCounts((c) => (c[page] === n ? c : { ...c, [page]: n })),
    [],
  )
  const onVerificationCount = useCallback((n: number) => countFor(OPS_VERIFICATION)(n), [countFor])
  const onClaimsCount = useCallback((n: number) => countFor(OPS_CLAIMS)(n), [countFor])
  if (forbidden) return <NotStaff />
  const page = [OPS_CLAIMS, OPS_LEGAL, OPS_SYSTEM, OPS_USERS].includes(path) ? path : OPS_VERIFICATION
  return (
    <StaffGate onForbidden={onForbidden}>
      <OpsShell path={page} counts={counts}>
        {page === OPS_CLAIMS ? (
          <ClaimsQueue onCount={onClaimsCount} onForbidden={onForbidden} />
        ) : page === OPS_LEGAL ? (
          <LegalPagesEditor onForbidden={onForbidden} />
        ) : page === OPS_SYSTEM ? (
          <SystemPage onForbidden={onForbidden} />
        ) : page === OPS_USERS ? (
          <UsersPage onForbidden={onForbidden} />
        ) : (
          <VerificationQueue onCount={onVerificationCount} onForbidden={onForbidden} />
        )}
      </OpsShell>
    </StaffGate>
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
