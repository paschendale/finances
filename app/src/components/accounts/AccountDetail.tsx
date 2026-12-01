import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, FileUp, List, Loader2, MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  createConversation, fetchAccountPage, formatBRL, monthName, monthRange, uploadFiles,
  type AccountMonth, type AccountPageData, type AttentionItem,
} from '@/lib/advisor-api';
import { AccountIcon } from '../AccountIcon';
import { PlanReview } from '../advisor/PlanReview';
import { useIsMobile } from '../advisor/useIsMobile';
import { AttentionCard, Btn, type AccountsNav } from './shared';
import { MONTH_STYLE, displayBalance, shortDate } from '@/lib/accountPages';

function MonthCard({ m, selected, onSelect, onLedger }: { m: AccountMonth; selected: boolean; onSelect: () => void; onLedger: () => void }) {
  const st = MONTH_STYLE[m.status];
  const pending = m.plans.find((p) => p.status === 'pending_approval');
  const sub = pending ? `${pending.needs} ${pending.needs === 1 ? 'item' : 'itens'}` : m.status === 'none' && m.entry_count > 0 ? `${m.entry_count} lanç.` : st.label;
  return (
    <div className={cn('rounded-xl border bg-white/[0.02] flex flex-col overflow-hidden transition-colors', selected ? 'border-white/60 bg-white/[0.06]' : 'border-white/[0.08] hover:border-white/20')}>
      <button type="button" onClick={onSelect} aria-pressed={selected} className="flex flex-col items-start gap-1.5 px-2.5 pt-2.5 pb-1.5 text-left w-full">
        <i className={cn('block w-full h-1 rounded-full', st.bar)} aria-hidden="true" />
        <b className="text-[13px] font-medium">{monthName(m.month)}</b>
        <span className={cn('text-[11px] leading-tight truncate w-full', st.text)}>{sub}</span>
      </button>
      <button type="button" onClick={onLedger} className="flex items-center gap-1 px-2.5 pb-2 text-[11px] text-sky-300/70 hover:text-sky-200 transition-colors" title={`Lançamentos de ${monthName(m.month, true)} no Ledger`}>
        <List className="w-3 h-3" aria-hidden="true" />Ledger
      </button>
    </div>
  );
}

function Stat({ n, label, warn }: { n: number | string; label: string; warn?: boolean }) {
  return (
    <div className={cn('rounded-lg p-3', warn ? 'bg-amber-500/[0.08]' : 'bg-white/[0.03]')}>
      <div className={cn('font-mono text-[20px]', warn && 'text-amber-300')}>{n}</div>
      <div className={cn('text-[12px]', warn ? 'text-amber-200/80' : 'text-muted-foreground')}>{label}</div>
    </div>
  );
}

function MonthDetail({ m, account, nav, onReview }: { m: AccountMonth; account: AccountPageData['account']; nav: AccountsNav; onReview: (planId: string) => void }) {
  const pending = m.plans.find((p) => p.status === 'pending_approval');
  const applied = m.plans.filter((p) => p.status === 'applied');
  const rec = m.reconciliation;
  const st = m.statements[m.statements.length - 1];
  const period = st?.period_start && st.period_end ? { start: st.period_start, end: st.period_end } : rec ? { start: rec.period_start, end: rec.period_end } : null;
  const range = monthRange(m.month);
  const latestStatement = m.statements.reduce<AccountMonth['statements'][number] | null>((acc, s) => (!acc || s.created_at > acc.created_at ? s : acc), null);

  return (
    <section className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-5 flex flex-col gap-4 min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[17px] font-semibold">
          {monthName(m.month, true)}{period ? <span className="text-muted-foreground font-normal text-[14px]"> · {shortDate(period.start)} a {shortDate(period.end)}</span> : null}
        </h2>
        {latestStatement && <span className="text-[12px] text-muted-foreground">extrato chegou {shortDate(latestStatement.created_at)} · {latestStatement.source === 'gmail' ? 'email' : latestStatement.source === 'web' ? 'arquivo enviado' : latestStatement.source}</span>}
      </div>

      {pending ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <Stat n={pending.items - pending.needs} label="já batiam" />
          <Stat n={pending.needs} label="precisam de você" warn={pending.needs > 0} />
          <Stat n={m.statements.reduce((s, x) => s + x.line_count, 0)} label="linhas no extrato" />
        </div>
      ) : m.status === 'none' ? (
        <p className="text-[14px] text-muted-foreground">Nenhum extrato deste mês. {m.entry_count > 0 ? `Há ${m.entry_count} lançamentos feitos à mão ou por outras fontes.` : 'Sem movimento.'}</p>
      ) : m.status === 'arrived' ? (
        <p className="text-[14px] text-muted-foreground">O extrato chegou e ainda não foi conferido. O agente faz isso sozinho, ou peça agora em "Precisa de você".</p>
      ) : null}

      {rec && (
        <div className="text-[14px] divide-y divide-white/[0.06]">
          <div className="flex justify-between py-2"><span>Saldo final no extrato</span><span className="font-mono">{rec.statement_closing != null ? formatBRL(rec.statement_closing) : '—'}</span></div>
          <div className="flex justify-between py-2"><span>Saldo aqui no mesmo dia</span><span className="font-mono">{rec.ledger_closing != null ? formatBRL(rec.ledger_closing) : '—'}</span></div>
          <div className="flex justify-between py-2">
            <span>Resultado</span>
            {rec.status === 'open'
              ? <span className="text-amber-300">falta explicar {formatBRL(rec.difference ?? 0)}</span>
              : <span className="text-emerald-300">✓ {rec.status === 'adjusted' ? 'bateu com ajuste' : 'bateu'}</span>}
          </div>
        </div>
      )}

      {applied.length > 0 && !pending && (
        <p className="text-[13px] text-muted-foreground">{applied.map((p) => p.title).join(' · ')} · aprovado</p>
      )}

      <div className="flex flex-wrap gap-2">
        {pending && <Btn primary onClick={() => onReview(pending.id)}>{pending.needs > 0 ? `Revisar ${pending.needs} ${pending.needs === 1 ? 'item' : 'itens'}` : 'Revisar e aprovar'}</Btn>}
        <Btn onClick={() => nav.openLedger(account.account_id, range.start, range.end)}><List className="w-3.5 h-3.5" />Lançamentos de {monthName(m.month)}</Btn>
        {period && (period.start !== range.start || period.end !== range.end) && (
          <Btn onClick={() => nav.openLedger(account.account_id, period.start, period.end)}>Período do extrato</Btn>
        )}
      </div>
    </section>
  );
}

function AskBox({ account, month, nav }: { account: AccountPageData['account']; month: string | null; nav: AccountsNav }) {
  const [text, setText] = useState('');
  const ask = useMutation({
    mutationFn: () => createConversation({ title: text.slice(0, 80), message: text, account_id: account.account_id, month: month ?? undefined }),
    onSuccess: (c) => nav.openAdvisor({ conversationId: c.id }),
  });
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) ask.mutate(); }}>
      <label htmlFor="ask-account" className="text-[12px] text-muted-foreground">O agente já sabe que é {account.account_name}{month ? `, ${monthName(month)}` : ''}.</label>
      <textarea id="ask-account" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: por que o iFood veio duas vezes?"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim()) ask.mutate(); } }}
        className="w-full resize-none rounded-lg border border-white/[0.12] bg-black/30 px-3 py-2 text-[14px] outline-none focus:border-white/30" />
      <Btn primary type="submit" disabled={!text.trim() || ask.isPending}>{ask.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Perguntar</Btn>
    </form>
  );
}

/** Drop or pick this account's current statement; the agent checks it right away. */
function StatementDrop({ account, working, plan, onSent, nav }: {
  account: AccountPageData['account'];
  working: boolean;
  plan: Extract<AttentionItem, { kind: 'plan' }> | null;
  onSent: () => void;
  nav: AccountsNav;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = useMutation({
    mutationFn: (files: File[]) => uploadFiles(files, { accountId: account.account_id }),
    onSuccess: () => { onSent(); void qc.invalidateQueries({ queryKey: ['accountPage', account.account_id] }); void qc.invalidateQueries({ queryKey: ['accountsOverview'] }); },
  });
  const pick = (list: FileList | null) => { const files = list ? Array.from(list) : []; if (files.length) send.mutate(files); };

  if (send.isSuccess) {
    const follow = <Btn onClick={() => nav.openAdvisor({ conversationId: send.data.conversation_id })}>Acompanhar</Btn>;
    if (!working && plan) {
      return (
        <div className="flex flex-col gap-2 text-[13px]">
          <span className="text-emerald-300">Pronto. A proposta está esperando você.</span>
          <div className="flex flex-wrap gap-2">
            <Btn primary onClick={() => nav.openAccount(account.account_id, { month: plan.month, planId: plan.plan_id })}>{plan.needs > 0 ? `Revisar ${plan.needs} ${plan.needs === 1 ? 'item' : 'itens'}` : 'Revisar e aprovar'}</Btn>
            <Btn onClick={() => send.reset()}>Mandar outro</Btn>
          </div>
        </div>
      );
    }
    if (!working) {
      return (
        <div className="flex flex-col gap-2 text-[13px]">
          <span className="text-muted-foreground">O agente terminou. Veja o que ele respondeu na conversa.</span>
          <div className="flex flex-wrap gap-2">{follow}<Btn onClick={() => send.reset()}>Mandar outro</Btn></div>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-2 text-[13px]">
        <span className="flex items-center gap-2 text-sky-300"><Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />O agente está conferindo com o que já está lançado. Isso leva alguns minutos; a proposta aparece aqui quando ficar pronta.</span>
        <div className="flex flex-wrap gap-2">{follow}</div>
      </div>
    );
  }
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); }}
      className={cn('flex flex-col items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-center transition-colors', over ? 'border-sky-300/60 bg-sky-300/[0.05]' : 'border-white/[0.15]')}
    >
      <FileUp className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
      <span className="text-[13px] text-muted-foreground">Arraste o arquivo do banco aqui (OFX, CSV, PDF ou foto)</span>
      <input ref={input} type="file" multiple className="hidden" onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
        accept=".ofx,.csv,.pdf,.xlsx,.xls,image/*" />
      <Btn primary onClick={() => input.current?.click()} disabled={send.isPending}>
        {send.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{send.isPending ? 'Enviando…' : 'Escolher arquivo'}
      </Btn>
      {send.isError && <span className="text-[12px] text-red-300">Não consegui enviar: {(send.error as Error).message}</span>}
    </div>
  );
}

/** "The agent is working on this account", with a way to watch it. */
function WorkingBanner({ working, nav }: { working: AccountPageData['working']; nav: AccountsNav }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-300/25 bg-sky-300/[0.05] px-4 py-3">
      <Loader2 className="w-4 h-4 animate-spin text-sky-300 shrink-0" aria-hidden="true" />
      <span className="text-[14px] text-sky-200 flex-1 min-w-0">
        O agente está trabalhando nesta conta{working.length === 1 ? <span className="text-sky-300/70"> · {working[0]!.title}</span> : ` (${working.length} conversas)`}
      </span>
      <Btn onClick={() => nav.openAdvisor({ conversationId: working[0]!.conversation_id })}>Acompanhar</Btn>
    </div>
  );
}

export function AccountDetail({ accountId, month, planId, nav, onBack, onSelectMonth, onReview }: {
  accountId: string;
  month: string | null;
  planId: string | null;
  nav: AccountsNav;
  onBack: () => void;
  onSelectMonth: (month: string) => void;
  onReview: (planId: string | null) => void;
}) {
  const mobile = useIsMobile();
  // Just after a file is sent the turn may not have started yet: keep looking for a little while.
  const [justSent, setJustSent] = useState(false);
  useEffect(() => {
    if (!justSent) return;
    const t = setTimeout(() => setJustSent(false), 20_000);
    return () => clearTimeout(t);
  }, [justSent]);
  const { data, isLoading, error } = useQuery({
    queryKey: ['accountPage', accountId],
    queryFn: () => fetchAccountPage(accountId),
    staleTime: 15_000,
    refetchInterval: (q) => ((q.state.data?.working.length ?? 0) > 0 || justSent ? 4_000 : false),
  });

  // Without a month in the URL, open the month that needs the household, else the latest with a statement, else the last.
  const selected = useMemo(() => {
    if (!data) return null;
    const ms = data.months;
    return ms.find((m) => m.month === month)
      ?? [...ms].reverse().find((m) => m.status === 'review' || m.status === 'diff' || m.status === 'arrived')
      ?? [...ms].reverse().find((m) => m.status === 'ok')
      ?? ms[ms.length - 1] ?? null;
  }, [data, month]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [accountId]);

  if (planId) {
    return <PlanReview planId={planId} onBack={() => onReview(null)} mobile={mobile} />;
  }
  if (isLoading) return <div className="py-16 flex justify-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  if (error || !data) return <div className="rounded-xl border border-white/[0.08] p-6 text-[14px] text-muted-foreground">Não consegui abrir esta conta agora.</div>;

  const { account } = data;
  const bal = displayBalance(account);
  // Plans are shown in the month; the page's own cards are the rest.
  const todo = data.attention.filter((i) => i.kind !== 'plan');
  const plan = data.attention.find((i): i is Extract<AttentionItem, { kind: 'plan' }> => i.kind === 'plan') ?? null;
  const working = data.working.length > 0 || (justSent && !plan);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5 min-w-0">
          <button type="button" onClick={onBack} className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground w-fit"><ArrowLeft className="w-3.5 h-3.5" />Contas</button>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight min-w-0">
            <AccountIcon accountName={account.account_name} icon={account.icon} color={account.color} size="sm" />
            <span className="truncate">{account.account_name}</span>
          </h1>
          <span className="text-[13px] text-muted-foreground">
            {account.reconciled_through ? `Extrato conferido até ${shortDate(account.reconciled_through)}` : 'Extrato nunca conferido'}
            {account.last_checked ? ` · saldo conferido ${shortDate(account.last_checked)}` : ''}
          </span>
        </div>
        <div className="text-right">
          <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">Saldo aqui</div>
          <div className={cn('font-mono text-[26px] tabular-nums', bal < 0 && 'text-red-300/90')}>{formatBRL(bal)}</div>
        </div>
      </div>

      {data.working.length > 0 && <WorkingBanner working={data.working} nav={nav} />}

      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">Meses</span>
          <span className="text-[11px] text-muted-foreground/60">verde conferido · laranja precisa de você · azul extrato chegou · cinza sem extrato</span>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-2">
          {data.months.map((m) => {
            const r = monthRange(m.month);
            return <MonthCard key={m.month} m={m} selected={selected?.month === m.month} onSelect={() => onSelectMonth(m.month)} onLedger={() => nav.openLedger(account.account_id, r.start, r.end)} />;
          })}
        </div>
      </section>

      <div className="grid gap-5 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4 min-w-0">
          {selected && <MonthDetail m={selected} account={account} nav={nav} onReview={(id) => onReview(id)} />}
          {todo.length > 0 && (
            <div className="grid gap-3 grid-cols-1 md:grid-cols-2">
              {todo.map((item) => <AttentionCard key={item.kind} item={item} nav={nav} showAccount={false} />)}
            </div>
          )}
        </div>
        <aside className="flex flex-col gap-4">
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 flex flex-col gap-3">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">Mandar extrato</span>
            <StatementDrop account={account} working={working} plan={plan} onSent={() => setJustSent(true)} nav={nav} />
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 flex flex-col gap-3">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">Perguntar sobre esta conta</span>
            <AskBox account={account} month={selected?.month ?? null} nav={nav} />
            {data.conversations.length > 0 && (
              <div className="flex flex-col gap-1 pt-1">
                <span className="text-[11px] text-muted-foreground/70">Conversas desta conta</span>
                {data.conversations.slice(0, 5).map((c) => (
                  <button key={c.id} type="button" onClick={() => nav.openAdvisor({ conversationId: c.id })} className="flex items-center gap-2 text-left text-[13px] text-sky-300/80 hover:text-sky-200 truncate">
                    <MessageSquare className="w-3 h-3 shrink-0" aria-hidden="true" /><span className="truncate">{c.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">Fontes</span>
            {data.sources.length === 0 && <span className="text-[13px] text-muted-foreground">Nenhuma fonte automática. Mande o extrato pelo agente ou confira o saldo de vez em quando.</span>}
            {data.sources.map((s) => (
              <div key={`${s.kind}:${s.label}`} className="flex justify-between gap-3 text-[13px]">
                <span className="truncate">{s.kind === 'mail' ? 'Email · ' : ''}{s.label}</span>
                <span className={cn('shrink-0', s.status === 'enabled' ? 'text-emerald-300/90' : s.status === 'pending' ? 'text-amber-300' : 'text-muted-foreground')}>
                  {s.status === 'enabled' ? 'ligada' : s.status === 'pending' ? 'decidir' : 'ignorada'}
                </span>
              </div>
            ))}
            <button type="button" onClick={nav.openSources} className="flex items-center gap-1 text-[12px] text-sky-300/80 hover:text-sky-200 w-fit">Gerenciar fontes <ExternalLink className="w-3 h-3" aria-hidden="true" /></button>
          </div>
        </aside>
      </div>
    </div>
  );
}
