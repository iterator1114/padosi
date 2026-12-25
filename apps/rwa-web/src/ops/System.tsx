import { useState } from 'react'
import { useI18n, type Key } from '../i18n'
import { AppConfigPage } from './AppConfig'
import { AuditTab } from './Audit'
import { BannerTab } from './Banner'
import { FlagsTab } from './Flags'
import { Button } from '../ui'

type Tab = 'flags' | 'audit' | 'banner' | 'config'
/** Figma CON-12/13/14 tabs: Flags · Audit log · App banner. App config (versions, grievance) is not in Figma yet. */
const TABS: { tab: Tab; label: Key; soon?: boolean }[] = [
  { tab: 'flags', label: 'sys_flags' },
  { tab: 'audit', label: 'sys_audit' },
  { tab: 'banner', label: 'sys_banner' },
  { tab: 'config', label: 'sys_config' },
]

const HEADS: Record<Tab, { title: Key; sub: Key }> = {
  flags: { title: 'ff_title', sub: 'ff_sub' },
  audit: { title: 'au_title', sub: 'au_sub' },
  banner: { title: 'bn_title', sub: 'bn_sub' },
  config: { title: 'cfg_title', sub: 'cfg_sub' },
}

/** /ops/system: the Padosi team's System page. */
export function SystemPage({ onForbidden }: { onForbidden: () => void }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('flags')
  const [adding, setAdding] = useState(false)
  const [exportAsk, setExportAsk] = useState(0)
  const head = HEADS[tab]
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1">{t(head.title)}</h1>
          <p className="text-body text-ink-2">{t(head.sub)}</p>
        </div>
        {tab === 'audit' && (
          <Button kind="secondary" onClick={() => setExportAsk((n) => n + 1)}>
            {t('au_export')}
          </Button>
        )}
        {tab === 'flags' && !adding && (
          <Button kind="secondary" onClick={() => setAdding(true)}>
            {t('ff_new')}
          </Button>
        )}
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
      {tab === 'flags' ? (
        <FlagsTab onForbidden={onForbidden} adding={adding} onAdded={() => setAdding(false)} />
      ) : tab === 'audit' ? (
        <AuditTab onForbidden={onForbidden} exportAsk={exportAsk} />
      ) : tab === 'banner' ? (
        <BannerTab onForbidden={onForbidden} />
      ) : (
        <AppConfigPage onForbidden={onForbidden} />
      )}
    </div>
  )
}
