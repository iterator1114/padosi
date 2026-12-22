import { useI18n } from '../i18n'
import { useSession } from '../session'
import { AppIcon, Button } from '../ui'

/** Signed in, but this number is not an RWA admin of any colony. */
export function NotAdmin() {
  const { t } = useI18n()
  const { logout } = useSession()
  return (
    <div className="flex h-full items-center justify-center p-4 sm:p-8">
      <div className="bg-surface border-line shadow-card flex w-full max-w-[440px] flex-col items-start gap-4 rounded-3xl border p-6 sm:p-9">
        <AppIcon />
        <h1 className="text-h1">{t('not_admin_title')}</h1>
        <p className="text-body text-ink-2">{t('not_admin_body')}</p>
        <Button kind="secondary" onClick={() => void logout()}>
          {t('log_out')}
        </Button>
      </div>
    </div>
  )
}
