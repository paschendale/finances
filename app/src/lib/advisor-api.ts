import { AUTH_TOKEN_KEY, logout } from './api';

export const ADVISOR_URL = (import.meta.env.VITE_APP_ADVISOR_URL as string | undefined) || 'http://localhost:3100';

// ─── Types ───────────────────────────────────────────────────────────────────

export type ConversationChannel = 'web' | 'discord' | 'system';

export interface Conversation {
  id: string;
  channel: ConversationChannel;
  external_ref: string | null;
  title: string;
  status: 'active' | 'archived';
  created_by: string | null;
  summary: string | null;
  created_at: string;
  last_activity_at: string;
}

export interface ConversationListRow extends Conversation {
  /** A Gmail statement is parsed here and its planning turn has not run yet (waiting for the usage gate) */
  waiting_turn: boolean;
  pending_plans: number;
  last_message: string | null;
  last_message_role: 'user' | 'assistant' | null;
  statement_count: number;
  /** The account the conversation is about: its own, else the one account its statements belong to */
  about_account_id: string | null;
  about_account_name: string | null;
  about_account_icon: string | null;
  about_account_color: string | null;
  /** The agent is answering in it right now */
  working: boolean;
}

export type MessageStatus = 'pending' | 'streaming' | 'done' | 'failed';

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  attachments: { statement_id?: string; filename: string }[];
  status: MessageStatus;
  created_at: string;
}

export interface StatementSummary {
  id: string;
  filename: string;
  institution: string | null;
  kind: string;
  format: string;
  status: string;
  period_start: string | null;
  period_end: string | null;
  closing_balance: number | null;
  line_count: number;
}

export type PlanStatus = 'draft' | 'pending_approval' | 'approved' | 'applying' | 'applied' | 'rejected' | 'failed';
export type PlanItemKind = 'create' | 'update' | 'delete' | 'adjust' | 'budget_upsert' | 'budget_delete' | 'mark_checked' | 'skip' | 'account_create' | 'account_update';
export type PlanItemStatus = 'proposed' | 'edited' | 'removed' | 'applied' | 'failed';

export interface BalanceCheck {
  ok: boolean;
  difference: number;
  account_name?: string | null;
  period_start?: string;
  period_end?: string;
  projected?: number;
  statement_closing?: number;
  ledger_opening?: number;
  cleared_total?: number;
  plan_delta?: number;
  outstanding_count?: number;
  outstanding_total?: number;
}

/** What the system did before the assistant: per statement, how many lines it vouched and corrected by itself */
export interface PlanDigestStatement {
  id: string;
  filename: string;
  period_start: string | null;
  period_end: string | null;
  line_count: number;
  auto_matched: number;
  amount_fixes: number;
  unmatched: number;
  outstanding: number;
}

export interface PlanResult {
  balance?: BalanceCheck | null;
  /** One check per statement period of the plan, oldest first */
  balances?: BalanceCheck[];
  digest?: { account_id: string; statements: PlanDigestStatement[] };
  apply?: {
    status: string;
    applied: number;
    failed: number;
    skipped: number;
    failed_items?: { seq: number; kind: string; error: string | null }[];
    reconciliation: { id: string; status: string; difference: number | null; period_end: string; cleared: number; outstanding: number; missing: number; notes: string | null } | null;
    reconciliations?: { id: string; status: string; difference: number | null; period_start: string; period_end: string; cleared: number; outstanding: number; missing: number }[];
  };
}

export interface Plan {
  id: string;
  conversation_id: string;
  statement_id: string | null;
  statement_ids: string[] | null;
  title: string;
  summary: string | null;
  status: PlanStatus;
  version: number;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  applied_at: string | null;
  result: PlanResult | null;
  created_at: string;
  updated_at: string;
  item_count: number;
  create_count: number;
  update_count: number;
  skip_count: number;
  adjust_count: number;
  delete_count: number;
  min_confidence: number;
}

export interface PlanEntry {
  account_id: string;
  account_name?: string | null;
  account_type?: string | null;
  amount: number;
  currency: string;
  exchange_rate: number;
  amount_base: number;
}

export interface SourceLine {
  hash: string;
  date: string;
  posted_at?: string;
  amount: number;
  currency: string;
  raw: string;
  description_hint: string;
  fitid?: string;
  kind: 'debit' | 'credit';
  balance_after?: number;
  alias?: { canonical_description: string; account_id: string | null } | null;
  candidates?: { category_name: string; score: number; confidence: number }[];
  already_in_ledger?: boolean;
  likely_duplicate?: boolean;
}

export interface PlanItem {
  id: string;
  plan_id: string;
  seq: number;
  kind: PlanItemKind;
  transaction_id: string | null;
  date: string | null;
  description: string | null;
  entries: PlanEntry[];
  payload: Record<string, unknown>;
  source_ref: { statement_id?: string; line_hash?: string; fitid?: string } | null;
  confidence: number | null;
  rationale: string | null;
  status: PlanItemStatus;
  applied_transaction_id: string | null;
  error: string | null;
  source_line: SourceLine | null;
}

export interface PlanDetail {
  plan: Plan;
  items: PlanItem[];
  statement: (Omit<StatementSummary, 'line_count'> & { line_count: number; account_id: string | null }) | null;
  statements?: (Omit<StatementSummary, 'line_count'> & { line_count: number; account_id: string | null })[];
  balance: BalanceCheck | null;
  /** One per statement period, oldest first */
  balances?: BalanceCheck[];
}

export interface ApplyResult {
  status: 'applied' | 'failed';
  applied: number;
  failed: number;
  skipped: number;
  items: { id: string; seq: number; kind: string; status: string; transaction_id: string | null; error: string | null }[];
  reconciliation: { reconciliation: { id: string; status: string; difference: number | null; period_end: string; notes: string | null } } | null;
  /** Reconciliations the plan reopened (cleared entries edited), with their state after apply */
  reopened?: { id: string; period_end: string; status: string; difference: number | null }[];
}

export interface AdvisorHealth {
  ok: boolean;
  claude: { loggedIn: boolean; expiresInHours: number | null; error?: string };
  gate: { open: boolean; reason: string } | null;
  pending_plans: number;
}

export interface ReconciliationStatus {
  account_id: string;
  account_name: string;
  reconciled_through: string | null;
  last_status: 'open' | 'balanced' | 'adjusted' | null;
  last_reconciliation_id: string | null;
  open_difference: number;
  suspense_balance: number;
  last_checked: string | null;
}

export type ConversationEvent =
  | { type: 'message'; messageId: string; role: 'user' | 'assistant' | 'system'; content: string; status: MessageStatus }
  | { type: 'text'; messageId: string; delta: string }
  | { type: 'tool'; messageId: string; phase: 'start' | 'end'; id: string; name?: string; summary?: string; isError?: boolean }
  | { type: 'status'; messageId: string; status: 'thinking' | 'streaming' | 'done' | 'failed'; error?: string }
  | { type: 'plan'; planId: string; status: string; version: number }
  | { type: 'conversation'; field: 'title' | 'summary' | 'status'; value: string };

export type GlobalEvent =
  | { type: 'plan'; planId: string; conversationId: string; status: string }
  | { type: 'statement'; statementId: string; conversationId: string | null; status: string }
  | { type: 'health'; claude: boolean }
  | { type: 'conversation_activity'; conversationId: string; event: ConversationEvent };

// ─── HTTP ────────────────────────────────────────────────────────────────────

// ---- account pages (docs/ADVISOR.md §20a) ------------------------------------------------------

export type MonthStatus = 'ok' | 'review' | 'diff' | 'arrived' | 'none';

export interface AccountMonth {
  month: string;
  status: MonthStatus;
  entry_count: number;
  plans: Array<{ id: string; conversation_id: string; title: string; status: string; needs: number; items: number; updated_at: string }>;
  statements: Array<{ id: string; filename: string | null; source: string; format: string | null; status: string; period_start: string | null; period_end: string | null; closing_balance: number | null; line_count: number; conversation_id: string | null; created_at: string }>;
  reconciliation: { id: string; status: string; period_start: string; period_end: string; statement_closing: number | null; ledger_closing: number | null; difference: number | null } | null;
}

export interface MoneyAccount {
  account_id: string;
  account_name: string;
  leaf_name: string;
  account_type: 'asset' | 'liability';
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

export type AttentionItem =
  | { kind: 'plan'; account_id: string | null; account_name: string | null; month: string | null; plan_id: string; conversation_id: string; title: string; needs: number; items: number }
  | { kind: 'statement'; account_id: string; account_name: string; month: string; conversation_id: string | null; count: number }
  | { kind: 'diff'; account_id: string; account_name: string; month: string; reconciliation_id: string; difference: number }
  | { kind: 'check'; account_id: string; account_name: string; balance: number; last_checked: string | null; reason: string | null }
  | { kind: 'source'; source_id: string; label: string; sender: string; sample_subject: string | null; message_count: number; filenames: string[] };

/** A conversation the agent is working on right now, tied to an account. */
export interface WorkingConversation {
  conversation_id: string;
  title: string;
}

export interface AccountsOverview {
  months: string[];
  attention: AttentionItem[];
  accounts: Array<MoneyAccount & { months: AccountMonth[]; working: WorkingConversation[] }>;
}

export interface AccountPageData {
  account: MoneyAccount;
  months: AccountMonth[];
  attention: AttentionItem[];
  conversations: Array<{ id: string; title: string; channel: string; status: string; last_activity_at: string }>;
  sources: Array<{ kind: 'mail' | 'upload' | 'sms'; label: string; status: string; last_at: string | null; source_id?: string }>;
  working: WorkingConversation[];
}

export interface MailSource {
  id: string;
  sender: string;
  subject_key: string;
  status: 'pending' | 'enabled' | 'ignored';
  account_id: string | null;
  account_name: string | null;
  label: string | null;
  sample_subject: string | null;
  sample_filenames: string[];
  message_count: number;
  first_seen_at: string;
  last_seen_at: string;
  last_used_at: string | null;
}

const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTH_FULL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "2026-12" → "dez" (short) or "dezembro de 2026" (long). */
export function monthName(ym: string, long = false): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return long ? `${MONTH_FULL[m - 1]} de ${y}` : MONTH_NAMES[m - 1] ?? ym;
}

/** First and last day of a YYYY-MM month, for the Ledger filter. */
export function monthRange(ym: string): { start: string; end: string } {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${ym}-01`, end: `${ym}-${String(last).padStart(2, '0')}` };
}

/** Readable domain of a mail source: "nubank.com.br · extrato da fatura do cartão nubank". */
export function mailSourceLabel(s: Pick<MailSource, 'sender' | 'subject_key' | 'label'>): string {
  if (s.label) return s.label;
  const domain = s.sender.split('@')[1] ?? s.sender;
  return s.subject_key ? `${domain} · ${s.subject_key}` : domain;
}

/** Whether a typed bank figure matches the ledger (liabilities: the bank shows what is owed, unsigned). */
export function balanceMatches(typed: number, ledger: number): boolean {
  return Math.abs(Math.abs(typed) - Math.abs(ledger)) < 0.005;
}

/** "1.234,56" / "1234.56" / "R$ 1.234" → number, or null. */
export function parseMoney(raw: string): number | null {
  let s = raw.replace(/[^\d,.-]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) ?? []).length > 1 || /^-?\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export class AdvisorApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = 'AdvisorApiError';
    this.status = status;
    this.body = body;
  }
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${ADVISOR_URL}${path}`, { ...init, headers: authHeaders({ ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...((init.headers as Record<string, string>) ?? {}) }) });
  if (res.status === 401) {
    logout();
    throw new AdvisorApiError(401, 'Session expired');
  }
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok && res.status !== 207) {
    const msg = (body as { error?: string } | null)?.error ?? res.statusText ?? 'Advisor request failed';
    throw new AdvisorApiError(res.status, msg, body);
  }
  return body as T;
}

export const fetchAdvisorHealth = () => fetch(`${ADVISOR_URL}/health`).then(async (r) => (await r.json()) as AdvisorHealth);
export const fetchConversations = () => request<ConversationListRow[]>('/conversations');
export const fetchConversation = (id: string) => request<{ conversation: Conversation; messages: Message[]; plans: Plan[]; statements: StatementSummary[]; busy: boolean }>(`/conversations/${id}`);
export const createConversation = (input: { title?: string; message?: string; context?: string; account_id?: string; month?: string }) =>
  request<Conversation>('/conversations', { method: 'POST', body: JSON.stringify(input) });
export const patchConversation = (id: string, patch: { title?: string; status?: 'active' | 'archived' }) =>
  request<Conversation>(`/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const sendMessage = (id: string, content: string) =>
  request<{ accepted: boolean; queued: boolean }>(`/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify({ content }) });
export const planNow = (id: string) => request<{ started: number }>(`/conversations/${id}/plan-now`, { method: 'POST' });
export const planAllNow = () => request<{ started: number; conversation_ids: string[] }>('/conversations/plan-now', { method: 'POST' });
/** "Deixar pra lá": set aside the statements still waiting in a conversation and archive it. */
export const dismissConversation = (id: string) => request<{ ignored_statements: number }>(`/conversations/${id}/dismiss`, { method: 'POST' });
export const stopConversation = (id: string) => request<{ stopped: boolean }>(`/conversations/${id}/stop`, { method: 'POST' });
export const fetchPlans = (status?: string) => request<Plan[]>(`/plans${status ? `?status=${encodeURIComponent(status)}` : ''}`);
export const fetchPlan = (id: string) => request<PlanDetail>(`/plans/${id}`);
export const patchPlanItem = (planId: string, itemId: string, patch: Partial<Pick<PlanItem, 'kind' | 'date' | 'description' | 'entries' | 'payload'>> & { status?: 'proposed' | 'edited' | 'removed' }) =>
  request<{ item: PlanItem; version: number }>(`/plans/${planId}/items/${itemId}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const approvePlan = (id: string, version: number) =>
  request<ApplyResult>(`/plans/${id}/approve`, { method: 'POST', body: JSON.stringify({ version }) });
export const rejectPlan = (id: string) => request<Plan>(`/plans/${id}/reject`, { method: 'POST' });
export const replan = (id: string, message: string) => request<{ accepted: boolean }>(`/plans/${id}/replan`, { method: 'POST', body: JSON.stringify({ message }) });
export const fetchAccountsOverview = () => request<AccountsOverview>('/accounts/overview');
export const fetchAccountPage = (id: string) => request<AccountPageData>(`/accounts/${id}/page`);
export const fetchMailSources = () => request<MailSource[]>('/sources');
export const decideMailSource = (id: string, input: { status: 'enabled' | 'ignored'; account_id?: string | null }) =>
  request<{ source: MailSource; read: { read: number; outcomes: string[] } | null }>(`/sources/${id}`, { method: 'POST', body: JSON.stringify(input) });
export const fetchReconciliationStatus = () => request<ReconciliationStatus[]>('/accounts/reconciliation-status');

export async function uploadFiles(files: File[], opts: { conversationId?: string; message?: string; accountId?: string } = {}): Promise<{ conversation_id: string; statements: unknown[] }> {
  const fd = new FormData();
  for (const f of files) fd.append('file', f, f.name);
  if (opts.message) fd.append('message', opts.message);
  if (opts.accountId) fd.append('account_id', opts.accountId);
  const path = opts.conversationId ? `/conversations/${opts.conversationId}/uploads` : '/uploads';
  return request(path, { method: 'POST', body: fd });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export const APPROVE_MIN_CONFIDENCE = 0.6;

/** Items the system drafted by itself (cent corrections from the statement) */
export const isAutoItem = (item: Pick<PlanItem, 'payload'>): boolean => Boolean(item.payload?.auto);

/** Lines the system checked without an item, summed over the plan's statements */
export function autoCheckedCount(plan: Pick<Plan, 'result'>): number {
  return (plan.result?.digest?.statements ?? []).reduce((n, s) => n + s.auto_matched, 0);
}

const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function monthLabel(date: string | null | undefined): string {
  const m = date ? /^(\d{4})-(\d{2})/.exec(date) : null;
  return m ? `${MONTHS_PT[Number(m[2]) - 1]} de ${m[1]}` : 'sem data';
}

/** Approve directly from the inline card only when the balance check passes and no item is doubtful. */
export function canApproveFromCard(plan: Pick<Plan, 'status' | 'min_confidence' | 'result'>): boolean {
  if (plan.status !== 'pending_approval') return false;
  const balance = plan.result?.balance ?? null;
  if (balance && !balance.ok) return false;
  return (plan.min_confidence ?? 1) >= APPROVE_MIN_CONFIDENCE;
}

export function channelLabel(c: Pick<Conversation, 'channel' | 'created_by'>): 'Web' | 'Discord' | 'Gmail' | 'Automático' {
  if (c.channel === 'discord') return 'Discord';
  if (c.channel === 'web') return 'Web';
  return c.created_by === 'gmail' ? 'Gmail' : 'Automático';
}

export const formatBRL = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);

// ─── SSE ─────────────────────────────────────────────────────────────────────

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/**
 * Incremental text/event-stream parser. Feed chunks, get complete events back; keeps the
 * unterminated tail for the next chunk.
 */
export class SseParser {
  private buffer = '';

  push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const out: SseEvent[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf('\n\n')) >= 0) {
      const block = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      const ev = parseSseBlock(block);
      if (ev) out.push(ev);
    }
    return out;
  }
}

export function parseSseBlock(block: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];
  let id: string | undefined;
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    else if (field === 'id') id = value;
  }
  if (data.length === 0) return null;
  return { event, data: data.join('\n'), id };
}

/**
 * Subscribes to an advisor SSE endpoint with fetch + ReadableStream (EventSource cannot send
 * the Authorization header). Reconnects with backoff until unsubscribed.
 */
export function subscribe(path: string, onEvent: (ev: SseEvent) => void, onStateChange?: (connected: boolean) => void): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let attempt = 0;

  const run = async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const res = await fetch(`${ADVISOR_URL}${path}`, { headers: authHeaders({ Accept: 'text/event-stream' }), signal: controller.signal });
        if (res.status === 401) { logout(); return; }
        if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
        attempt = 0;
        onStateChange?.(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseParser();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const ev of parser.push(decoder.decode(value, { stream: true }))) onEvent(ev);
        }
      } catch {
        /* reconnect below */
      }
      onStateChange?.(false);
      if (stopped) return;
      attempt++;
      await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** Math.min(attempt, 5))));
    }
  };
  void run();
  return () => {
    stopped = true;
    controller?.abort();
  };
}
