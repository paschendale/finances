import type { MonthStatus, MoneyAccount } from './advisor-api';

export const MONTH_STYLE: Record<MonthStatus, { bar: string; text: string; label: string }> = {
  ok: { bar: 'bg-emerald-500/80', text: 'text-emerald-300/90', label: 'conferido' },
  review: { bar: 'bg-amber-400', text: 'text-amber-300', label: 'para revisar' },
  diff: { bar: 'bg-amber-400', text: 'text-amber-300', label: 'diferença' },
  arrived: { bar: 'bg-sky-400/80', text: 'text-sky-300', label: 'extrato chegou' },
  none: { bar: 'bg-white/10', text: 'text-muted-foreground/60', label: 'sem extrato' },
};

/** The figure people expect: what a card owes shows as negative, like the other pages. */
export function displayBalance(a: Pick<MoneyAccount, 'account_type' | 'balance'>): number {
  return a.account_type === 'liability' ? -a.balance : a.balance;
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}` : iso;
}
