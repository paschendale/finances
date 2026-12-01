/**
 * Data for the web app's account pages (docs/ADVISOR.md §20a): one status per account and month,
 * the list of things that need the household ("Precisa de você"), and one account's page.
 *
 * A month belongs to the period end of a statement or reconciliation, so a card bill closing on
 * 01/12 is December's.
 */
import type { Queryable } from '../db/client.js';
import { many, maybeOne } from '../db/client.js';
import { sourceLabel, type MailSourceRow, listSources } from '../gmail/sources.js';

export type MonthStatus = 'ok' | 'review' | 'diff' | 'arrived' | 'none';

export interface MonthFacts {
  /** A plan for this month's statements waits for approval */
  pendingPlan: boolean;
  /** Latest reconciliation of the month, if any */
  reconciliation: 'balanced' | 'adjusted' | 'open' | null;
  /** Statements of the month by status */
  statementsApplied: number;
  statementsWaiting: number;
}

/**
 * One word per month for the strip: review (a plan waits), diff (an open reconciliation), arrived (a
 * statement came and was not planned yet), ok (reconciled, or every statement applied), none.
 */
export function monthStatus(f: MonthFacts): MonthStatus {
  if (f.pendingPlan) return 'review';
  if (f.reconciliation === 'open') return 'diff';
  if (f.statementsWaiting > 0) return 'arrived';
  if (f.reconciliation === 'balanced' || f.reconciliation === 'adjusted' || f.statementsApplied > 0) return 'ok';
  return 'none';
}

/** The last `count` months ending at `today`'s month, oldest first, as YYYY-MM. */
export function lastMonths(today: string, count: number): string[] {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export interface MonthPlan {
  id: string;
  conversation_id: string;
  title: string;
  status: string;
  /** Items that need a look (not skipped, not removed, not auto-checked) */
  needs: number;
  items: number;
  updated_at: string;
}

export interface MonthStatement {
  id: string;
  filename: string | null;
  source: string;
  format: string | null;
  status: string;
  period_start: string | null;
  period_end: string | null;
  closing_balance: number | null;
  line_count: number;
  conversation_id: string | null;
  created_at: string;
}

export interface MonthReconciliation {
  id: string;
  status: string;
  period_start: string;
  period_end: string;
  statement_closing: number | null;
  ledger_closing: number | null;
  difference: number | null;
}

export interface AccountMonth {
  month: string;
  status: MonthStatus;
  entry_count: number;
  plans: MonthPlan[];
  statements: MonthStatement[];
  reconciliation: MonthReconciliation | null;
}

export interface AccountSummary {
  account_id: string;
  account_name: string;
  leaf_name: string;
  account_type: string;
  subtype: string | null;
  balance: number;
  icon: string | null;
  color: string | null;
  last_checked: string | null;
  reconciled_through: string | null;
  check_tier: string | null;
  check_due: boolean;
  check_due_on: string | null;
  check_reason: string | null;
  last_entry_date: string | null;
}

const ACCOUNT_COLS = `ab.account_id, ab.account_name, ab.leaf_name, ab.account_type, ab.subtype, ab.balance::float8 AS balance, ab.icon, ab.color,
  ab.last_checked, ab.reconciled_through::text, ab.check_tier, ab.check_due, ab.check_due_on::text, ab.check_reason, ab.last_entry_date::text`;

/** Visible top-level money accounts (assets and liabilities), the ones the account pages are about. */
export async function moneyAccounts(q: Queryable, accountId?: string): Promise<AccountSummary[]> {
  return many<AccountSummary>(
    q,
    `SELECT ${ACCOUNT_COLS} FROM account_balances ab
     WHERE ab.account_type IN ('asset', 'liability') AND ab.hidden = false AND ab.parent_id IS NULL
       AND ($1::uuid IS NULL OR ab.account_id = $1)
     ORDER BY ab.account_type, ab.account_name`,
    [accountId ?? null],
  );
}

/** Month rows for the given accounts and months (YYYY-MM, oldest first). */
export async function accountMonths(q: Queryable, accountIds: string[], months: string[]): Promise<Map<string, AccountMonth[]>> {
  const from = `${months[0]}-01`;
  const out = new Map<string, AccountMonth[]>();
  if (accountIds.length === 0 || months.length === 0) return out;

  const [statements, recs, plans, entries] = await Promise.all([
    many<MonthStatement & { account_id: string; month: string }>(
      q,
      `SELECT s.id, s.account_id, to_char(COALESCE(s.period_end, s.created_at::date), 'YYYY-MM') AS month, s.filename, s.source, s.format, s.status,
              s.period_start::text, s.period_end::text, s.closing_balance::float8, COALESCE(jsonb_array_length(s.lines), 0) AS line_count,
              s.conversation_id, s.created_at
       FROM advisor_statements s
       WHERE s.account_id = ANY ($1) AND COALESCE(s.period_end, s.created_at::date) >= $2::date AND s.status NOT IN ('ignored', 'failed')
       ORDER BY s.period_end, s.created_at`,
      [accountIds, from],
    ),
    many<MonthReconciliation & { account_id: string; month: string }>(
      q,
      `SELECT DISTINCT ON (r.account_id, date_trunc('month', r.period_end))
              r.id, r.account_id, to_char(r.period_end, 'YYYY-MM') AS month, r.status, r.period_start::text, r.period_end::text,
              r.statement_closing::float8, r.ledger_closing::float8, r.difference::float8
       FROM reconciliations r
       WHERE r.account_id = ANY ($1) AND r.period_end >= $2::date AND r.status <> 'abandoned'
       ORDER BY r.account_id, date_trunc('month', r.period_end), r.period_end DESC, r.created_at DESC`,
      [accountIds, from],
    ),
    many<MonthPlan & { account_id: string; month: string }>(
      q,
      `SELECT DISTINCT ON (p.id, s.account_id, to_char(s.period_end, 'YYYY-MM'))
              p.id, s.account_id, to_char(COALESCE(s.period_end, s.created_at::date), 'YYYY-MM') AS month, p.conversation_id, p.title, p.status, p.updated_at,
              (SELECT count(*) FROM advisor_plan_items i WHERE i.plan_id = p.id AND i.status <> 'removed')::int AS items,
              (SELECT count(*) FROM advisor_plan_items i WHERE i.plan_id = p.id AND i.status <> 'removed' AND i.kind <> 'skip'
                 AND COALESCE(i.payload->>'auto', 'false') IN ('false', ''))::int AS needs
       FROM advisor_plans p
       JOIN advisor_statements s ON s.id = ANY (COALESCE(p.statement_ids, '{}'::uuid[]) || CASE WHEN p.statement_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.statement_id] END)
       WHERE s.account_id = ANY ($1) AND COALESCE(s.period_end, s.created_at::date) >= $2::date
         AND p.status IN ('pending_approval', 'applied', 'failed')
       ORDER BY p.id, s.account_id, to_char(s.period_end, 'YYYY-MM'), p.updated_at DESC`,
      [accountIds, from],
    ),
    many<{ account_id: string; month: string; n: number }>(
      q,
      `SELECT e.account_id, to_char(t.date, 'YYYY-MM') AS month, count(*)::int AS n
       FROM entries e JOIN transactions t ON t.id = e.transaction_id
       WHERE e.account_id = ANY ($1) AND t.date >= $2::date
       GROUP BY 1, 2`,
      [accountIds, from],
    ),
  ]);

  for (const id of accountIds) {
    out.set(
      id,
      months.map((month) => {
        const st = statements.filter((s) => s.account_id === id && s.month === month).map(({ account_id: _a, month: _m, ...s }) => ({ ...s, line_count: Number(s.line_count) }));
        const rec = recs.find((r) => r.account_id === id && r.month === month) ?? null;
        const pl = plans.filter((p) => p.account_id === id && p.month === month).map(({ account_id: _a, month: _m, ...p }) => p);
        const facts: MonthFacts = {
          pendingPlan: pl.some((p) => p.status === 'pending_approval'),
          reconciliation: (rec?.status as MonthFacts['reconciliation']) ?? null,
          statementsApplied: st.filter((s) => s.status === 'applied').length,
          statementsWaiting: st.filter((s) => s.status === 'received' || s.status === 'parsed').length,
        };
        const reconciliation = rec ? (({ account_id: _a, month: _m, ...r }) => r)(rec) : null;
        return {
          month,
          status: monthStatus(facts),
          entry_count: entries.find((e) => e.account_id === id && e.month === month)?.n ?? 0,
          plans: pl,
          statements: st,
          reconciliation,
        };
      }),
    );
  }
  return out;
}

export type AttentionItem =
  | { kind: 'plan'; account_id: string | null; account_name: string | null; month: string | null; plan_id: string; conversation_id: string; title: string; needs: number; items: number }
  | { kind: 'statement'; account_id: string; account_name: string; month: string; conversation_id: string | null; count: number }
  | { kind: 'diff'; account_id: string; account_name: string; month: string; reconciliation_id: string; difference: number }
  | { kind: 'check'; account_id: string; account_name: string; balance: number; last_checked: string | null; reason: string | null }
  | { kind: 'source'; source_id: string; label: string; sender: string; sample_subject: string | null; message_count: number; filenames: string[] };

/**
 * Everything that waits for the household, one item per topic: plans waiting (by account when the
 * plan comes from an account's statements), statements not planned yet, open reconciliation
 * differences, balance checks due, and new mail senders.
 */
export async function attentionItems(q: Queryable, opts: { accountId?: string } = {}): Promise<AttentionItem[]> {
  const acc = opts.accountId ?? null;
  const [plans, waiting, diffs, checks, sources] = await Promise.all([
    many<{ plan_id: string; conversation_id: string; title: string; account_id: string | null; account_name: string | null; month: string | null; needs: number; items: number }>(
      q,
      `SELECT p.id AS plan_id, p.conversation_id, p.title, a.account_id, h.full_name AS account_name, a.month,
              (SELECT count(*) FROM advisor_plan_items i WHERE i.plan_id = p.id AND i.status <> 'removed')::int AS items,
              (SELECT count(*) FROM advisor_plan_items i WHERE i.plan_id = p.id AND i.status <> 'removed' AND i.kind <> 'skip'
                 AND COALESCE(i.payload->>'auto', 'false') IN ('false', ''))::int AS needs
       FROM advisor_plans p
       LEFT JOIN LATERAL (
         SELECT s.account_id, to_char(max(COALESCE(s.period_end, s.created_at::date)), 'YYYY-MM') AS month
         FROM advisor_statements s
         WHERE s.account_id IS NOT NULL
           AND s.id = ANY (COALESCE(p.statement_ids, '{}'::uuid[]) || CASE WHEN p.statement_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.statement_id] END)
         GROUP BY s.account_id ORDER BY 2 DESC LIMIT 1
       ) a ON true
       LEFT JOIN advisor_conversations c ON c.id = p.conversation_id
       LEFT JOIN account_names_hierarchical h ON h.id = COALESCE(a.account_id, c.account_id)
       WHERE p.status = 'pending_approval' AND ($1::uuid IS NULL OR COALESCE(a.account_id, c.account_id) = $1)
       ORDER BY p.updated_at DESC`,
      [acc],
    ),
    many<{ account_id: string; account_name: string; month: string; conversation_id: string | null; count: number }>(
      q,
      `SELECT s.account_id, h.full_name AS account_name, to_char(max(COALESCE(s.period_end, s.created_at::date)), 'YYYY-MM') AS month,
              (array_agg(s.conversation_id ORDER BY s.created_at DESC))[1] AS conversation_id, count(*)::int AS count
       FROM advisor_statements s JOIN account_names_hierarchical h ON h.id = s.account_id
       WHERE s.status IN ('received', 'parsed') AND s.account_id IS NOT NULL AND ($1::uuid IS NULL OR s.account_id = $1)
         AND NOT EXISTS (
           SELECT 1 FROM advisor_plans p WHERE p.status IN ('draft', 'pending_approval')
             AND s.id = ANY (COALESCE(p.statement_ids, '{}'::uuid[]) || CASE WHEN p.statement_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.statement_id] END))
       GROUP BY s.account_id, h.full_name`,
      [acc],
    ),
    many<{ account_id: string; account_name: string; month: string; reconciliation_id: string; difference: number }>(
      q,
      `SELECT s.account_id, h.full_name AS account_name, to_char(r.period_end, 'YYYY-MM') AS month, r.id AS reconciliation_id, s.open_difference::float8 AS difference
       FROM account_reconciliation_status s
       JOIN reconciliations r ON r.id = s.last_reconciliation_id
       JOIN account_names_hierarchical h ON h.id = s.account_id
       JOIN accounts a ON a.id = s.account_id AND a.hidden = false
       WHERE s.last_status = 'open' AND abs(s.open_difference) >= 0.005 AND ($1::uuid IS NULL OR s.account_id = $1)`,
      [acc],
    ),
    many<{ account_id: string; account_name: string; balance: number; last_checked: string | null; reason: string | null }>(
      q,
      `SELECT ab.account_id, ab.account_name, ab.balance::float8 AS balance, ab.last_checked, ab.check_reason AS reason
       FROM account_balances ab
       WHERE ab.hidden = false AND ab.parent_id IS NULL AND ab.check_due AND ($1::uuid IS NULL OR ab.account_id = $1)
       ORDER BY ab.check_due_on, ab.account_name`,
      [acc],
    ),
    acc ? Promise.resolve([] as MailSourceRow[]) : listSources(q, { status: ['pending'] }),
  ]);

  // An account with a plan waiting does not also get a "statement arrived" or "check" card: the plan
  // is the next step there.
  const planAccounts = new Set(plans.map((p) => p.account_id).filter(Boolean));
  return [
    ...plans.map((p) => ({ kind: 'plan' as const, ...p })),
    ...waiting.filter((w) => !planAccounts.has(w.account_id)).map((w) => ({ kind: 'statement' as const, ...w })),
    ...diffs.filter((d) => !planAccounts.has(d.account_id)).map((d) => ({ kind: 'diff' as const, ...d })),
    ...checks.filter((c) => !planAccounts.has(c.account_id)).map((c) => ({ kind: 'check' as const, ...c })),
    ...sources.map((s) => ({ kind: 'source' as const, source_id: s.id, label: sourceLabel(s), sender: s.sender, sample_subject: s.sample_subject, message_count: s.message_count, filenames: s.sample_filenames })),
  ];
}

/** Account and month a plan is about (its statements), for links and Discord wording. */
export async function planAccount(q: Queryable, planId: string): Promise<{ account_id: string; account_name: string; month: string } | null> {
  return maybeOne(
    q,
    `SELECT s.account_id, h.full_name AS account_name, to_char(max(COALESCE(s.period_end, s.created_at::date)), 'YYYY-MM') AS month
     FROM advisor_plans p
     JOIN advisor_statements s ON s.id = ANY (COALESCE(p.statement_ids, '{}'::uuid[]) || CASE WHEN p.statement_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.statement_id] END)
     JOIN account_names_hierarchical h ON h.id = s.account_id
     WHERE p.id = $1
     GROUP BY s.account_id, h.full_name ORDER BY 3 DESC LIMIT 1`,
    [planId],
  );
}

export interface AccountConversation {
  id: string;
  title: string;
  channel: string;
  status: string;
  last_activity_at: string;
}

export async function accountConversations(q: Queryable, accountId: string, limit = 10): Promise<AccountConversation[]> {
  return many<AccountConversation>(
    q,
    `SELECT id, title, channel, status, last_activity_at FROM advisor_conversations
     WHERE account_id = $1 OR external_ref = 'gmail:' || $1::text
     ORDER BY last_activity_at DESC LIMIT $2`,
    [accountId, limit],
  );
}

/** Sources that feed an account: mail sources linked to it, plus the other ways statements arrived. */
export async function accountSources(q: Queryable, accountId: string): Promise<Array<{ kind: 'mail' | 'upload' | 'sms'; label: string; status: string; last_at: string | null; source_id?: string }>> {
  const [mail, other] = await Promise.all([
    many<MailSourceRow>(q, `SELECT s.*, NULL::text AS account_name FROM advisor_mail_sources s WHERE s.account_id = $1 ORDER BY s.last_seen_at DESC`, [accountId]),
    many<{ source: string; last_at: string }>(
      q,
      `SELECT source, max(created_at)::text AS last_at FROM advisor_statements WHERE account_id = $1 AND source <> 'gmail' GROUP BY source`,
      [accountId],
    ),
  ]);
  return [
    ...mail.map((m) => ({ kind: 'mail' as const, label: sourceLabel(m), status: m.status, last_at: m.last_used_at ?? m.last_seen_at, source_id: m.id })),
    ...other.map((o) => ({ kind: (o.source === 'sms' ? 'sms' : 'upload') as 'sms' | 'upload', label: o.source === 'web' ? 'Arquivo enviado' : o.source, status: 'enabled', last_at: o.last_at })),
  ];
}

export interface WorkingConversation {
  conversation_id: string;
  title: string;
}

/**
 * Accounts the agent is working on now: busy conversations that belong to an account, or that hold
 * statements of it (a mailed statement, an upload from the account page).
 */
export async function workingAccounts(q: Queryable, busyIds: string[]): Promise<Map<string, WorkingConversation[]>> {
  const out = new Map<string, WorkingConversation[]>();
  if (busyIds.length === 0) return out;
  const rows = await many<{ account_id: string; conversation_id: string; title: string }>(
    q,
    `SELECT DISTINCT a.account_id, c.id AS conversation_id, c.title
     FROM advisor_conversations c
     CROSS JOIN LATERAL (
       SELECT c.account_id WHERE c.account_id IS NOT NULL
       UNION SELECT s.account_id FROM advisor_statements s WHERE s.conversation_id = c.id AND s.account_id IS NOT NULL
     ) a
     WHERE c.id = ANY ($1::uuid[])`,
    [busyIds],
  );
  for (const r of rows) {
    const list = out.get(r.account_id) ?? [];
    list.push({ conversation_id: r.conversation_id, title: r.title });
    out.set(r.account_id, list);
  }
  return out;
}
