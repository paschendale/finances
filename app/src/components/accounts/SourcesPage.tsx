import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { decideMailSource, fetchAccountsOverview, fetchMailSources, mailSourceLabel, type MailSource } from '@/lib/advisor-api';
import { Btn } from './shared';
import { shortDate } from '@/lib/accountPages';

function SourceRow({ s, accounts }: { s: MailSource; accounts: Array<{ account_id: string; account_name: string }> }) {
  const qc = useQueryClient();
  const [account, setAccount] = useState<string>(s.account_id ?? '');
  const [read, setRead] = useState<number | null>(null);
  const decide = useMutation({
    mutationFn: (status: 'enabled' | 'ignored') => decideMailSource(s.id, { status, account_id: account || null }),
    onSuccess: (r) => {
      if (r.read) setRead(r.read.read);
      void qc.invalidateQueries({ queryKey: ['mailSources'] });
      void qc.invalidateQueries({ queryKey: ['accountsOverview'] });
    },
  });
  return (
    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-3 items-center px-4 py-3.5 border-t border-white/[0.05]">
      <div className="min-w-0">
        <div className="text-[14px] font-medium truncate">{mailSourceLabel(s)}</div>
        <div className="text-[12px] text-muted-foreground truncate">
          {s.sender} · {s.message_count} email{s.message_count === 1 ? '' : 's'} · último {shortDate(s.last_seen_at)}{s.sample_filenames[0] ? ` · ${s.sample_filenames[0]}` : ''}
        </div>
        {read !== null && <div className="text-[12px] text-sky-300 mt-1">Li {read} email{read === 1 ? '' : 's'} que já tinham chegado. O agente confere em seguida.</div>}
      </div>
      <div>
        <label className="sr-only" htmlFor={`acc-${s.id}`}>Conta</label>
        <select id={`acc-${s.id}`} value={account} onChange={(e) => setAccount(e.target.value)} disabled={s.status === 'ignored'}
          className="w-full rounded-lg border border-white/[0.12] bg-black/30 px-2.5 py-2 text-[13px] outline-none">
          <option value="">{s.status === 'enabled' ? 'O agente descobre a conta' : 'Qual conta? (opcional)'}</option>
          {accounts.map((a) => <option key={a.account_id} value={a.account_id}>{a.account_name}</option>)}
        </select>
      </div>
      <div className="flex gap-2 md:justify-end">
        {s.status === 'enabled' ? (
          <>
            <span className="text-[13px] text-emerald-300/90 self-center px-1">ligada</span>
            {account !== (s.account_id ?? '') && <Btn onClick={() => decide.mutate('enabled')} disabled={decide.isPending}>Salvar</Btn>}
            <Btn onClick={() => decide.mutate('ignored')} disabled={decide.isPending}>Desligar</Btn>
          </>
        ) : (
          <>
            <Btn primary={s.status === 'pending'} onClick={() => decide.mutate('enabled')} disabled={decide.isPending}>
              {decide.isPending && decide.variables === 'enabled' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Ler esses emails
            </Btn>
            {s.status === 'pending' && <Btn onClick={() => decide.mutate('ignored')} disabled={decide.isPending}>Ignorar sempre</Btn>}
          </>
        )}
      </div>
    </div>
  );
}

export function SourcesPage() {
  const { data: sources = [], isLoading, error } = useQuery({ queryKey: ['mailSources'], queryFn: fetchMailSources, staleTime: 15_000 });
  const { data: overview } = useQuery({ queryKey: ['accountsOverview'], queryFn: fetchAccountsOverview, staleTime: 30_000 });
  const accounts = overview?.accounts ?? [];

  if (isLoading) return <div className="py-16 flex justify-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  if (error) return <div className="rounded-xl border border-white/[0.08] p-6 text-[14px] text-muted-foreground">Não consegui falar com o agente agora.</div>;

  const groups: Array<{ key: MailSource['status']; title: string; hint: string }> = [
    { key: 'pending', title: 'Remetentes novos', hint: 'Pergunto uma vez só. Nada disso vira conversa até você ligar.' },
    { key: 'enabled', title: 'Ligadas', hint: 'O agente lê os anexos destes emails assim que chegam.' },
    { key: 'ignored', title: 'Ignoradas', hint: 'Nunca são lidas.' },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-[20px] font-semibold tracking-tight">Fontes de dados</h2>
        <p className="text-[14px] text-muted-foreground mt-1">O agente só lê os emails ligados aqui. O resto do email é ignorado sem abrir conversa. Arquivos que você manda pelo agente são sempre lidos.</p>
      </div>
      {groups.map((g) => {
        const rows = sources.filter((s) => s.status === g.key);
        if (rows.length === 0 && g.key !== 'enabled') return null;
        return (
          <section key={g.key} className={cn('rounded-xl border overflow-hidden', g.key === 'pending' ? 'border-amber-500/25' : 'border-white/[0.08]')}>
            <div className="px-4 py-3 flex flex-wrap items-baseline gap-x-3">
              <span className="text-[14px] font-semibold">{g.title} · {rows.length}</span>
              <span className="text-[12px] text-muted-foreground">{g.hint}</span>
            </div>
            {rows.map((s) => <SourceRow key={s.id} s={s} accounts={accounts} />)}
            {rows.length === 0 && <div className="px-4 py-3 border-t border-white/[0.05] text-[13px] text-muted-foreground">Nenhuma ainda.</div>}
          </section>
        );
      })}
    </div>
  );
}
