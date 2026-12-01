import { cn } from '@/lib/utils';
import { AccountsPage } from '../AccountsPage';
import type { AdvisorTarget } from '../advisor/AdvisorPage';
import { AccountsOverview } from './AccountsOverview';
import { AccountDetail } from './AccountDetail';
import { SourcesPage } from './SourcesPage';
import type { AccountsNav } from './shared';

export type AccountsTab = 'overview' | 'sources' | 'manage';

export interface AccountsTarget {
  tab: AccountsTab;
  accountId: string | null;
  month: string | null;
  /** Plan being reviewed inside the account page */
  planId: string | null;
}

const TABS: Array<{ key: AccountsTab; label: string }> = [
  { key: 'overview', label: 'Visão geral' },
  { key: 'sources', label: 'Fontes' },
  { key: 'manage', label: 'Gerenciar' },
];

/** The Accounts view: overview with what needs the household, one page per account, mail sources, and the old management grid. */
export function AccountsHome({ target, onChange, onOpenLedger, onOpenAdvisor }: {
  target: AccountsTarget;
  onChange: (t: AccountsTarget) => void;
  onOpenLedger: (accountId: string, start: string, end: string) => void;
  onOpenAdvisor: (t: AdvisorTarget) => void;
}) {
  const nav: AccountsNav = {
    openAccount: (accountId, opts) => onChange({ tab: 'overview', accountId, month: opts?.month ?? null, planId: opts?.planId ?? null }),
    openLedger: onOpenLedger,
    openAdvisor: onOpenAdvisor,
    openSources: () => onChange({ tab: 'sources', accountId: null, month: null, planId: null }),
  };

  if (target.accountId) {
    return (
      <AccountDetail
        accountId={target.accountId}
        month={target.month}
        planId={target.planId}
        nav={nav}
        onBack={() => onChange({ tab: 'overview', accountId: null, month: null, planId: null })}
        onSelectMonth={(month) => onChange({ ...target, month, planId: null })}
        onReview={(planId) => onChange({ ...target, planId })}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5 w-fit" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={target.tab === t.key}
            onClick={() => onChange({ tab: t.key, accountId: null, month: null, planId: null })}
            className={cn('px-4 py-1.5 rounded-md text-[13px] font-medium transition-colors', target.tab === t.key ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground/80')}
          >
            {t.label}
          </button>
        ))}
      </div>
      {target.tab === 'sources' ? <SourcesPage /> : target.tab === 'manage' ? <AccountsPage onOpenAdvisor={onOpenAdvisor} /> : <AccountsOverview nav={nav} />}
    </div>
  );
}
