import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { markAccountChecked } from '@/lib/api';
import {
  balanceMatches, createConversation, decideMailSource, dismissConversation, formatBRL, monthName, parseMoney, planNow,
  type AttentionItem,
} from '@/lib/advisor-api';
import { shortDate } from '@/lib/accountPages';
import type { AdvisorTarget } from '../advisor/AdvisorPage';

/** How the app navigates from the account pages. */
export interface AccountsNav {
  openAccount: (accountId: string, opts?: { month?: string | null; planId?: string | null }) => void;
  openLedger: (accountId: string, start: string, end: string) => void;
  openAdvisor: (target: AdvisorTarget) => void;
  openSources: () => void;
}

/** Small primary/secondary buttons in the account pages' style. */
export function Btn({ primary, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-all active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none min-h-9',
        primary ? 'bg-foreground text-background hover:bg-foreground/90' : 'border border-white/[0.12] text-foreground hover:bg-white/[0.05]',
        className,
      )}
    />
  );
}

function Card({ label, title, children, actions }: { label: string; title: string; children?: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 flex flex-col gap-2.5 min-w-0">
      <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 truncate">{label}</span>
      <div className="text-[15px] font-medium leading-snug">{title}</div>
      {children && <div className="text-[13px] leading-relaxed text-muted-foreground">{children}</div>}
      <div className="flex flex-wrap gap-2 mt-auto pt-1">{actions}</div>
    </div>
  );
}

/** A balance check: type what the bank app shows, or say it is the same. */
function CheckCard({ item, nav, label }: { item: Extract<AttentionItem, { kind: 'check' }>; nav: AccountsNav; label: string }) {
  const qc = useQueryClient();
  const [value, setValue] = useState('');
  const [result, setResult] = useState<null | { ok: true } | { ok: false; typed: number }>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['accountsOverview'] }).then(() => qc.invalidateQueries({ queryKey: ['accountPage'] }));
  const mark = useMutation({ mutationFn: () => markAccountChecked(item.account_id), onSuccess: () => { setResult({ ok: true }); void done(); } });
  const investigate = useMutation({
    mutationFn: async (typed: number) => createConversation({
      title: `Diferença no saldo de ${item.account_name}`,
      message: `O app do banco mostra ${formatBRL(typed)} em ${item.account_name}; aqui está ${formatBRL(Math.abs(item.balance))}. De onde vem a diferença?`,
      account_id: item.account_id,
    }),
    onSuccess: (c) => nav.openAdvisor({ conversationId: c.id }),
  });
  const submit = () => {
    const typed = parseMoney(value);
    if (typed === null) return;
    if (balanceMatches(typed, item.balance)) mark.mutate();
    else setResult({ ok: false, typed });
  };
  const ledger = Math.abs(item.balance);
  return (
    <Card label={label} title="Quanto o app do banco mostra?" actions={
      result?.ok ? <span className="text-[13px] text-emerald-300">✓ Bateu. Conferida hoje.</span>
      : result && !result.ok ? (
        <>
          <span className="text-[13px] text-amber-300 w-full">Diferença de {formatBRL(Math.abs(result.typed) - ledger)}</span>
          <Btn primary onClick={() => investigate.mutate(result.typed)} disabled={investigate.isPending}>{investigate.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Investigar com o agente</Btn>
          <Btn onClick={() => setResult(null)}>Digitar de novo</Btn>
        </>
      ) : (
        <form className="flex flex-wrap gap-2 w-full" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="sr-only" htmlFor={`chk-${item.account_id}`}>Valor no app do banco</label>
          <input id={`chk-${item.account_id}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="R$"
            className="w-28 flex-1 min-w-0 rounded-lg border border-white/[0.12] bg-black/30 px-3 py-2 text-[14px] font-mono outline-none focus:border-white/30" />
          <Btn primary type="submit" disabled={!value || mark.isPending}>Conferir</Btn>
          <Btn onClick={() => mark.mutate()} disabled={mark.isPending}>Está igual</Btn>
        </form>
      )
    }>
      Aqui está <span className="font-mono text-foreground">{formatBRL(ledger)}</span>{item.last_checked ? ` · conferida em ${shortDate(item.last_checked)}` : ' · nunca conferida'}
    </Card>
  );
}

function SourceCard({ item, nav }: { item: Extract<AttentionItem, { kind: 'source' }>; nav: AccountsNav }) {
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: (status: 'enabled' | 'ignored') => decideMailSource(item.source_id, { status }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['accountsOverview'] }); void qc.invalidateQueries({ queryKey: ['mailSources'] }); },
  });
  return (
    <Card label="Email novo" title={item.label} actions={
      <>
        <Btn onClick={() => decide.mutate('enabled')} disabled={decide.isPending}>{decide.isPending && decide.variables === 'enabled' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Ler esses emails</Btn>
        <Btn onClick={() => decide.mutate('ignored')} disabled={decide.isPending}>Ignorar sempre</Btn>
        <button type="button" onClick={nav.openSources} className="text-[12px] text-sky-300/80 hover:text-sky-200 px-1">Fontes</button>
      </>
    }>
      {item.message_count} email{item.message_count === 1 ? '' : 's'}{item.filenames[0] ? ` · ${item.filenames[0]}` : ''}
    </Card>
  );
}

/** One "Precisa de você" card; `showAccount` puts the account in the label (overview). */
export function AttentionCard({ item, nav, showAccount = true }: { item: AttentionItem; nav: AccountsNav; showAccount?: boolean }) {
  const qc = useQueryClient();
  const plan = useMutation({
    mutationFn: (conversationId: string) => planNow(conversationId),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['accountsOverview'] }); void qc.invalidateQueries({ queryKey: ['accountPage'] }); },
  });
  const investigate = useMutation({
    mutationFn: async (d: Extract<AttentionItem, { kind: 'diff' }>) => createConversation({
      title: `Diferença em ${d.account_name} (${monthName(d.month)})`,
      message: `A conferência de ${monthName(d.month, true)} em ${d.account_name} ficou com diferença de ${formatBRL(d.difference)}. Me ajuda a achar?`,
      account_id: d.account_id, month: d.month,
    }),
    onSuccess: (c) => nav.openAdvisor({ conversationId: c.id }),
  });
  const dismiss = useMutation({
    mutationFn: (conversationId: string) => dismissConversation(conversationId),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['accountsOverview'] }); void qc.invalidateQueries({ queryKey: ['accountPage'] }); void qc.invalidateQueries({ queryKey: ['advisorConversations'] }); },
  });
  const accountLabel = (name: string | null) => (showAccount && name ? name : '');

  switch (item.kind) {
    case 'plan': {
      const label = [accountLabel(item.account_name), item.month ? monthName(item.month, true) : ''].filter(Boolean).join(' · ') || 'Agente';
      return (
        <Card label={label} title={item.title} actions={
          <Btn primary onClick={() => (item.account_id ? nav.openAccount(item.account_id, { month: item.month, planId: item.plan_id }) : nav.openAdvisor({ planId: item.plan_id, conversationId: item.conversation_id }))}>
            {item.needs > 0 ? `Revisar ${item.needs} ${item.needs === 1 ? 'item' : 'itens'}` : 'Revisar e aprovar'}
          </Btn>
        }>
          {item.items - item.needs > 0 ? `${item.items - item.needs} já batiam com o que estava lançado.` : 'Plano pronto para aprovar.'}
        </Card>
      );
    }
    case 'statement':
      return (
        <Card label={[accountLabel(item.account_name), monthName(item.month, true)].filter(Boolean).join(' · ')} title={item.count === 1 ? 'Extrato chegou' : `${item.count} extratos chegaram`} actions={
          plan.isSuccess ? <span className="text-[13px] text-sky-300">O agente está lendo. O plano aparece aqui quando ficar pronto.</span> : (
            <>
              <Btn primary onClick={() => item.conversation_id && plan.mutate(item.conversation_id)} disabled={!item.conversation_id || plan.isPending}>{plan.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Conferir agora</Btn>
              {item.conversation_id && <Btn onClick={() => nav.openAdvisor({ conversationId: item.conversation_id })}>Ver conversa</Btn>}
              {item.conversation_id && (
                <Btn onClick={() => { if (window.confirm('Deixar este extrato de lado? O agente não vai conferir nem lançar nada dele.')) dismiss.mutate(item.conversation_id!); }} disabled={dismiss.isPending}>Deixar pra lá</Btn>
              )}
            </>
          )
        }>
          O agente confere sozinho quando houver folga. Quer agora?
        </Card>
      );
    case 'diff':
      return (
        <Card label={[accountLabel(item.account_name), monthName(item.month, true)].filter(Boolean).join(' · ')} title={`Falta explicar ${formatBRL(item.difference)}`} actions={
          <>
            <Btn primary onClick={() => investigate.mutate(item)} disabled={investigate.isPending}>Investigar com o agente</Btn>
            <Btn onClick={() => nav.openAccount(item.account_id, { month: item.month })}>Ver o mês</Btn>
          </>
        }>
          A conferência do extrato não fechou com o que está lançado.
        </Card>
      );
    case 'check':
      return <CheckCard item={item} nav={nav} label={accountLabel(item.account_name) || 'Conferir saldo'} />;
    case 'source':
      return <SourceCard item={item} nav={nav} />;
  }
}
