import { useState } from 'react'
import { useI18n, type Key } from '../i18n'
import { AppConfigPage } from './AppConfig'
import { BannerTab } from './Banner'

type Tab = 'flags' | 'audit' | 'banner' | 'config'
/** Figma CON-12/13/14 tabs: Flags · Audit log · App banner. App config (versions, grievance) is not in Figma yet. */
const TABS: { tab: Tab; label: Key; soon?: boolean }[] = [
  { tab: 'flags', label: 'sys_flags', soon: true },
  { tab: 'audit', label: 'sys_audit', soon: true },
  { tab: 'banner', label: 'sys_banner' },
  { tab: 'config', label: 'sys_config' },
]

/** /ops/system: the Padosi team's System page. */
export function SystemPage({ onForbidden }: { onForbidden: () => void }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('banner')
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1">{t(tab === 'banner' ? 'bn_title' : 'cfg_title')}</h1>
        <p className="text-body text-ink-2">{t(tab === 'banner' ? 'bn_sub' : 'cfg_sub')}</p>
      </header>
      <div role="tablist" className="border-line flex gap-1 overflow-x-auto border-b">
        {TABS.map((x) => (
          <button
            key={x.tab}
            role="tab"
            aria-selected={tab === x.tab}
            aria-disabled={x.soon}
            title={x.soon ? t('ops_soon') : undefined}
            onClick={() => !x.soon && setTab(x.tab)}
            className={`text-label -mb-px border-b-2 px-4 py-2.5 whitespace-nowrap ${
              tab === x.tab
                ? 'border-brand text-brand-ink'
                : x.soon
                  ? 'text-ink-2 cursor-not-allowed border-transparent opacity-50'
                  : 'text-ink-2 hover:text-ink cursor-pointer border-transparent'
            }`}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      {tab === 'banner' ? (
        <BannerTab onForbidden={onForbidden} />
      ) : (
        <AppConfigPage onForbidden={onForbidden} />
      )}
    </div>
  )
}
