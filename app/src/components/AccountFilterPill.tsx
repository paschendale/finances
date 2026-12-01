import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Account } from '@/lib/api';
import { AccountIcon } from './AccountIcon';

const GROUPS: Array<{ label: string; match: (a: Account) => boolean }> = [
  { label: 'Contas e cartões', match: (a) => a.account_type === 'asset' || a.account_type === 'liability' },
  { label: 'Categorias', match: (a) => a.account_type === 'expense' || a.account_type === 'income' },
];

/**
 * A pill next to the date presets: "Todas as contas", or the picked account(s) with an × to clear.
 * Opens a small searchable list; picking toggles an account.
 */
export function AccountFilterPill({ accounts, value, onChange }: { accounts: Account[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    search.current?.focus();
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const visible = useMemo(() => accounts.filter((a) => !a.hidden), [accounts]);
  const picked = visible.filter((a) => value.includes(a.account_id));
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = visible.filter((a) => !q || a.account_name.toLowerCase().includes(q));
    return GROUPS.map((g) => ({ label: g.label, rows: hits.filter(g.match).sort((x, y) => x.account_name.localeCompare(y.account_name)) })).filter((g) => g.rows.length > 0);
  }, [visible, query]);

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  const short = (name: string) => name.split(':').pop() ?? name;
  const active = picked.length > 0;

  return (
    <div ref={box} className="relative">
      <div
        className={cn(
          'flex items-center rounded-full text-sm font-medium transition-all',
          active ? 'bg-white text-black shadow-lg' : 'bg-white/5 hover:bg-white/10 text-muted-foreground',
        )}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={active ? 'Gastos e receitas mostram só o que passou por estas contas. Os saldos continuam gerais.' : undefined}
          className={cn('flex items-center gap-2 py-1.5 max-w-[240px]', active ? 'pl-2 pr-1' : 'px-4')}
        >
          {active && picked.length === 1 && <AccountIcon accountName={picked[0]!.account_name} icon={picked[0]!.icon} color={picked[0]!.color} size="sm" />}
          <span className="truncate">{!active ? 'Todas as contas' : picked.length === 1 ? short(picked[0]!.account_name) : `${picked.length} contas`}</span>
          {!active && <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', open && 'rotate-180')} />}
        </button>
        {active && (
          <button type="button" onClick={() => { onChange([]); setOpen(false); }} aria-label="Ver todas as contas" title="Ver todas as contas"
            className="mr-1 w-6 h-6 rounded-full flex items-center justify-center text-black/50 hover:text-black hover:bg-black/10 transition-colors">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute right-0 mt-2 w-[300px] max-w-[calc(100vw-32px)] rounded-2xl border border-white/10 bg-[#141416]/95 backdrop-blur-2xl shadow-2xl z-[60] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-white/[0.06]">
            <Search className="w-3.5 h-3.5 text-white/30" />
            <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar conta"
              className="flex-1 bg-transparent outline-none text-[13px] text-white placeholder:text-white/30" />
          </div>
          <div className="max-h-[320px] overflow-y-auto py-1">
            {groups.map((g) => (
              <div key={g.label} className="py-1">
                <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-widest text-white/30">{g.label}</div>
                {g.rows.map((a) => {
                  const on = value.includes(a.account_id);
                  return (
                    <button key={a.account_id} type="button" onClick={() => toggle(a.account_id)}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[13px] text-white/85 hover:bg-white/[0.06] transition-colors">
                      <AccountIcon accountName={a.account_name} icon={a.icon} color={a.color} size="sm" />
                      <span className="flex-1 truncate">{a.account_name}</span>
                      {on && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ))}
            {groups.length === 0 && <div className="px-3 py-4 text-[13px] text-white/40">Nenhuma conta com esse nome.</div>}
          </div>
          {active && (
            <button type="button" onClick={() => { onChange([]); setOpen(false); }}
              className="w-full px-3 py-2.5 border-t border-white/[0.06] text-[13px] text-white/60 hover:text-white hover:bg-white/[0.04] text-left">
              Ver todas as contas
            </button>
          )}
        </div>
      )}
    </div>
  );
}
