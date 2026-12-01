import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fetchAccountsOverview, formatBRL, monthName, type AccountMonth, type AccountsOverview as Overview, type AttentionItem, type MoneyAccount } from '@/lib/advisor-api';
import { AccountIcon } from '../AccountIcon';
import { AttentionCard, type AccountsNav } from './shared';
import { MONTH_STYLE, displayBalance, shortDate } from '@/lib/accountPages';

type Row = MoneyAccount & { months: AccountMonth[] };

const GROUPS: Array<{ key: string; label: string; match: (a: Row) => boolean }> = [
  { key: 'cards', label: 'Cartões', match: (a) => a.account_type === 'liability' && a.subtype !== 'loan' },
  { key: 'invest', label: 'Investimentos', match: (a) => a.subtype === 'investments' },
  { key: 'property', label: 'Bens e financiamentos', match: (a) => a.subtype === 'property' || a.subtype === 'loan' },
  { key: 'cash', label: 'Contas e carteiras', match: () => true },
];

/** Idle, empty and never asked about: folded away under one line. */
function isQuiet(a: Row): boolean {
  return Math.abs(a.balance) < 0.005 && a.months.every((m) => m.status === 'none' && m.entry_count === 0);
}

/** One short phrase about where an account stands, the most urgent first. */
function situation(a: Row, items: AttentionItem[]): { text: string; tone: 'warn' | 'ok' | 'mute' | 'work' } {
  if (a.working.length > 0) return { text: 'Agente conferindo…', tone: 'work' };
  const mine = items.filter((i) => 'account_id' in i && i.account_id === a.account_id);
  const plan = mine.find((i) => i.kind === 'plan');
  if (plan && plan.kind === 'plan') return { text: plan.needs > 0 ? `${plan.needs} ${plan.needs === 1 ? 'item' : 'itens'} para revisar` : 'Plano para aprovar', tone: 'warn' };
  const diff = mine.find((i) => i.kind === 'diff');
  if (diff && diff.kind === 'diff') return { text: `Diferença em ${monthName(diff.month)}`, tone: 'warn' };
  if (mine.some((i) => i.kind === 'statement')) return { text: 'Extrato chegou', tone: 'warn' };
  if (mine.some((i) => i.kind === 'check')) return { text: 'Conferir saldo', tone: 'warn' };
  if (a.reconciled_through) return { text: `Conferida até ${shortDate(a.reconciled_through)}`, tone: 'ok' };
  if (a.last_checked) return { text: `Saldo conferido ${shortDate(a.last_checked)}`, tone: 'ok' };
  if (a.check_tier === 'never') return { text: 'Não precisa conferir', tone: 'mute' };
  return { text: '—', tone: 'mute' };
}

const TONE = { warn: 'text-amber-300', ok: 'text-emerald-300/90', mute: 'text-muted-foreground/60', work: 'text-sky-300' } as const;

function MonthDots({ months, onPick }: { months: AccountMonth[]; onPick: (m: AccountMonth) => void }) {
  return (
    <span className="flex gap-1">
      {months.map((m) => (
        <button
          key={m.month}
          type="button"
          onClick={(e) => { e.stopPropagation(); onPick(m); }}
          title={`${monthName(m.month, true)}: ${MONTH_STYLE[m.status].label}`}
          aria-label={`${monthName(m.month, true)}: ${MONTH_STYLE[m.status].label}`}
          className={cn('w-3.5 h-3.5 rounded-[4px] transition-transform hover:scale-125', MONTH_STYLE[m.status].bar)}
        />
      ))}
    </span>
  );
}

function AccountRow({ a, items, nav }: { a: Row; items: AttentionItem[]; nav: AccountsNav }) {
  const s = situation(a, items);
  const bal = displayBalance(a);
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => nav.openAccount(a.account_id)}
      onKeyDown={(e) => { if (e.key === 'Enter') nav.openAccount(a.account_id); }}
      className="grid grid-cols-[28px_minmax(0,1fr)_auto] sm:grid-cols-[28px_minmax(0,1fr)_120px_170px_140px] gap-x-4 gap-y-1 items-center px-4 py-3 border-t border-white/[0.05] hover:bg-white/[0.03] cursor-pointer transition-colors"
    >
      <AccountIcon accountName={a.account_name} icon={a.icon} color={a.color} size="sm" />
      <span className="text-[14px] font-medium truncate">{a.account_name}</span>
      <span className="hidden sm:flex"><MonthDots months={a.months} onPick={(m) => nav.openAccount(a.account_id, { month: m.month })} /></span>
      <span className={cn('hidden sm:flex items-center gap-1.5 text-[13px] truncate', TONE[s.tone])}>{s.tone === 'work' && <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />}{s.text}</span>
      <span className={cn('text-[14px] font-mono text-right tabular-nums', bal < 0 ? 'text-red-300/90' : 'text-foreground')}>{formatBRL(bal)}</span>
      <span className={cn('sm:hidden col-start-2 col-span-2 flex items-center gap-1.5 text-[12px]', TONE[s.tone])}>{s.tone === 'work' && <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />}{s.text}</span>
    </div>
  );
}

export function AccountsOverview({ nav }: { nav: AccountsNav }) {
  const { data, isLoading, error } = useQuery<Overview>({
    queryKey: ['accountsOverview'],
    queryFn: fetchAccountsOverview,
    staleTime: 30_000,
    // While the agent works on an account, look again every few seconds so the row turns into "revisar" by itself.
    refetchInterval: (q) => (q.state.data?.accounts.some((a) => a.working.length > 0) ? 5_000 : false),
  });
  const [showQuiet, setShowQuiet] = useState(false);

  const groups = useMemo(() => {
    if (!data) return [];
    const taken = new Set<string>();
    const active = data.accounts.filter((a) => !isQuiet(a));
    return GROUPS.map((g) => {
      const rows = active.filter((a) => !taken.has(a.account_id) && g.match(a));
      rows.forEach((a) => taken.add(a.account_id));
      return { ...g, rows };
    }).filter((g) => g.rows.length > 0)
      .sort((x, y) => ['cash', 'cards', 'invest', 'property'].indexOf(x.key) - ['cash', 'cards', 'invest', 'property'].indexOf(y.key));
  }, [data]);
  const quiet = useMemo(() => data?.accounts.filter(isQuiet) ?? [], [data]);

  if (isLoading) return <div className="py-16 flex justify-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  if (error || !data) {
    return <div className="rounded-xl border border-white/[0.08] p-6 text-[14px] text-muted-foreground">Não consegui falar com o agente agora. A aba Gerenciar continua funcionando.</div>;
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-[20px] font-semibold tracking-tight">Precisa de você</h2>
          <span className="text-[13px] text-muted-foreground">{data.attention.length === 0 ? 'Nada agora. Tudo em dia.' : `${data.attention.length} ${data.attention.length === 1 ? 'coisa' : 'coisas'}`}</span>
        </div>
        {data.attention.length > 0 && (
          <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
            {data.attention.map((item) => <AttentionCard key={`${item.kind}:${'plan_id' in item ? item.plan_id : 'source_id' in item ? item.source_id : item.account_id}`} item={item} nav={nav} />)}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-white/[0.08] overflow-hidden">
        <div className="hidden sm:grid grid-cols-[28px_minmax(0,1fr)_120px_170px_140px] gap-4 px-4 py-2.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
          <span /><span>Conta</span><span>{monthName(data.months[0]!)} → {monthName(data.months[data.months.length - 1]!)}</span><span>Situação</span><span className="text-right">Saldo</span>
        </div>
        {groups.map((g) => (
          <div key={g.key}>
            <div className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 bg-white/[0.02] border-t border-white/[0.05]">{g.label}</div>
            {g.rows.map((a) => <AccountRow key={a.account_id} a={a} items={data.attention} nav={nav} />)}
          </div>
        ))}
        {quiet.length > 0 && (
          <>
            <button type="button" onClick={() => setShowQuiet((v) => !v)} className="w-full flex items-center gap-2 px-4 py-3 border-t border-white/[0.05] text-[13px] text-muted-foreground hover:text-foreground transition-colors">
              {showQuiet ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              {quiet.length} {quiet.length === 1 ? 'conta zerada e parada' : 'contas zeradas e paradas'}
            </button>
            {showQuiet && quiet.map((a) => <AccountRow key={a.account_id} a={a} items={data.attention} nav={nav} />)}
          </>
        )}
      </section>
      <p className="text-[12px] text-muted-foreground/60 -mt-4">
        Quadradinhos: <span className="text-emerald-300/90">verde</span> conferido · <span className="text-amber-300">laranja</span> precisa de você · <span className="text-sky-300">azul</span> extrato chegou · cinza sem extrato. Clique num mês para abrir.
      </p>
    </div>
  );
}
