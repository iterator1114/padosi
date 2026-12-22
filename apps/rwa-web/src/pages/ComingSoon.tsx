import { useI18n } from '../i18n'
import { navigate } from '../router'
import { Button } from '../ui'

export function ComingSoon() {
  const { t } = useI18n()
  return (
    <div className="bg-surface border-line flex max-w-[560px] flex-col items-start gap-3 rounded-[18px] border p-8">
      <h1 className="text-h1">{t('coming_soon')}</h1>
      <p className="text-body text-ink-2">{t('coming_soon_body')}</p>
      <Button onClick={() => navigate('/')}>{t('go_dashboard')}</Button>
    </div>
  )
}
