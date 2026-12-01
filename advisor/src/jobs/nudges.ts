import type { AppContext } from '../context.js';
import { many } from '../db/client.js';
import { getState, setState } from '../db/repo/misc.js';
import { scoped } from '../log.js';
import { accountLink, webAppLink } from '../notify.js';

const log = scoped('jobs.nudges');

export interface DueAccount {
  account_id: string;
  account_name: string;
  account_type: string;
  balance: number;
  last_entry_date: string | null;
  last_checked: string | null;
  days_since_check: number | null;
  check_tier: string;
  check_due_on: string;
  check_reason: 'never_checked' | 'moved' | 'cadence';
}

/** Accounts due for a balance check; the cadence lives in the view account_check_status (migration 0057). */
export async function findDueAccounts(ctx: AppContext): Promise<DueAccount[]> {
  return many<DueAccount>(
    ctx.db,
    `SELECT ab.account_id, ab.account_name, ab.account_type, ab.balance, ab.last_entry_date, ab.last_checked,
            CASE WHEN ab.last_checked IS NULL THEN NULL ELSE (CURRENT_DATE - ab.last_checked::date) END AS days_since_check,
            ab.check_tier, ab.check_due_on::text AS check_due_on, ab.check_reason
     FROM account_balances ab
     WHERE ab.hidden = false AND ab.parent_id IS NULL AND ab.check_due
     ORDER BY ab.check_due_on, ab.account_name`,
  );
}

function todayKey(tz: string): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: tz });
}

const fmt = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);

export interface StaleNudgeState {
  day: string;
  accounts: string[];
  posted_at?: string;
}

/**
 * Post only when an account newly becomes due (not in the last nudge); no weekly repeat, since the
 * accounts page keeps showing what is due. Never twice on the same day.
 */
export function shouldNudge(due: string[], last: StaleNudgeState | null, today: string): boolean {
  if (due.length === 0) return false;
  if (!last) return true;
  if (last.day === today) return false;
  const known = new Set(last.accounts ?? []);
  return due.some((id) => !known.has(id));
}

export function dueReason(a: Pick<DueAccount, 'check_reason' | 'days_since_check'>): string {
  if (a.check_reason === 'never_checked') return 'nunca conferida';
  if (a.check_reason === 'moved') return 'teve movimento depois da última conferência';
  return a.days_since_check != null ? `conferida há ${a.days_since_check} dias` : 'passou do prazo de conferência';
}

/** Daily check, posts only per shouldNudge. No Claude call needed. */
export async function staleAccountsJob(ctx: AppContext): Promise<void> {
  const key = todayKey(ctx.config.TZ);
  const last = await getState<StaleNudgeState>(ctx.db, 'last_stale_nudge');
  const due = await findDueAccounts(ctx);
  if (!shouldNudge(due.map((a) => a.account_id), last, key)) return;
  const known = new Set(last?.accounts ?? []);
  const fresh = due.filter((a) => !known.has(a.account_id));
  const one = fresh.length === 1 ? fresh[0]! : null;
  await ctx.notifier.notice({
    key: 'stale-accounts',
    title: one ? `${one.account_name}: quanto o app mostra?` : 'Conferir saldo',
    status: one ? `Aqui está ${fmt(Math.abs(Number(one.balance)))}` : `${fresh.length} contas: ${fresh.slice(0, 3).map((a) => a.account_name).join(', ')}${fresh.length > 3 ? '…' : ''}`,
    lines: ['Responda aqui com o valor do app, ou confira na página da conta.'],
    link: one ? accountLink(ctx.config.WEB_APP_URL, one.account_id) : webAppLink(ctx.config.WEB_APP_URL, { view: 'accounts' }),
    context: `Balance-check nudge (cadence from account_check_status). Newly due: ${fresh.map((a) => `${a.account_name} (${a.account_id}, balance ${a.balance}, last_checked ${a.last_checked ?? 'never'}, last entry ${a.last_entry_date ?? 'none'}, tier ${a.check_tier}, why ${a.check_reason})`).join('; ')}. Also due: ${due.filter((a) => known.has(a.account_id)).map((a) => a.account_name).join(', ') || 'none'}. The person replies with balances or "sem movimento"; follow the check-in procedure.`,
  });
  await setState(ctx.db, 'last_stale_nudge', { day: key, accounts: due.map((a) => a.account_id), posted_at: new Date().toISOString() } satisfies StaleNudgeState);
  log.info({ count: due.length, fresh: fresh.length }, 'balance check nudge posted');
}
