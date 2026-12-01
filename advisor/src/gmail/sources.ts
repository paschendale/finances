/**
 * Mail sources: the household decides which senders the advisor reads (migration 0060). A source is
 * a sender plus the shape of the subject, so one bank's account statement, card bill and marketing
 * PDFs are separate sources. Mail with a statement-like attachment from a source that is not enabled
 * is never parsed, routed by Claude or turned into a conversation: it is counted here and the
 * household is asked once ("ler ou ignorar?").
 */
import type { Queryable } from '../db/client.js';
import { many, maybeOne } from '../db/client.js';

export type MailSourceStatus = 'pending' | 'enabled' | 'ignored';

export interface MailSource {
  id: string;
  sender: string;
  subject_key: string;
  status: MailSourceStatus;
  account_id: string | null;
  label: string | null;
  sample_subject: string | null;
  sample_filenames: string[];
  message_ids: string[];
  message_count: number;
  first_seen_at: string;
  last_seen_at: string;
  last_used_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  notified_at: string | null;
}

/** How many message ids a pending source keeps, so enabling it can read what already arrived. */
export const KEEP_MESSAGE_IDS = 24;

const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'feb', 'apr', 'aug', 'sep', 'oct', 'dec',
];
const MONTH_RE = new RegExp(`\\b(${MONTHS.join('|')})\\b`, 'giu');

/**
 * The stable part of a subject: lower case, no digits, dates, amounts or month names, no reply or
 * forward prefixes, whitespace and punctuation runs collapsed. "Extrato da fatura - Novembro/2026"
 * and "Extrato da fatura - Dezembro/2026" give the same key.
 */
export function subjectKey(subject: string | null | undefined): string {
  let s = (subject ?? '').toLowerCase().normalize('NFC');
  s = s.replace(/^\s*((re|fw|fwd|enc|res)\s*:\s*)+/giu, '');
  s = s.replace(/r\$\s*[\d.,]+/gu, ' ');
  s = s.replace(MONTH_RE, ' ');
  s = s.replace(/\d+/gu, ' ');
  s = s.replace(/[^\p{L}]+/gu, ' ');
  return s.trim().replace(/\s+/g, ' ').slice(0, 80);
}

export function normalizeSender(sender: string | null | undefined): string {
  return (sender ?? '').trim().toLowerCase();
}

/** A short name for a source, shown on the Sources page and in notices: "nubank.com.br · extrato da fatura". */
export function sourceLabel(s: Pick<MailSource, 'sender' | 'subject_key' | 'label'>): string {
  if (s.label) return s.label;
  const domain = s.sender.split('@')[1] ?? s.sender;
  return s.subject_key ? `${domain} · ${s.subject_key}` : domain;
}

/**
 * Looks the source of a mail up and records that it was seen. Returns the source and whether it was
 * created by this call (a new sender: the household is asked once).
 */
export async function touchSource(
  q: Queryable,
  input: { sender: string | null; subject: string; filenames: string[]; messageId: string },
): Promise<{ source: MailSource; created: boolean }> {
  const sender = normalizeSender(input.sender);
  const key = subjectKey(input.subject);
  const row = await maybeOne<MailSource & { created: boolean }>(
    q,
    `INSERT INTO advisor_mail_sources (sender, subject_key, sample_subject, sample_filenames, message_ids, message_count)
     VALUES ($1, $2, $3, $4, ARRAY[$5::text], 1)
     ON CONFLICT (sender, subject_key) DO UPDATE SET
       last_seen_at = now(),
       sample_subject = EXCLUDED.sample_subject,
       sample_filenames = EXCLUDED.sample_filenames,
       message_count = advisor_mail_sources.message_count + CASE WHEN $5 = ANY (advisor_mail_sources.message_ids) THEN 0 ELSE 1 END,
       message_ids = CASE WHEN $5 = ANY (advisor_mail_sources.message_ids) THEN advisor_mail_sources.message_ids
                          ELSE (ARRAY[$5::text] || advisor_mail_sources.message_ids)[1:${KEEP_MESSAGE_IDS}] END
     RETURNING *, (xmax = 0) AS created`,
    [sender, key, input.subject.slice(0, 200), input.filenames.slice(0, 6), input.messageId],
  );
  const { created, ...source } = row!;
  return { source, created };
}

export async function markSourceUsed(q: Queryable, id: string, accountId: string | null): Promise<void> {
  await q.query(
    `UPDATE advisor_mail_sources SET last_used_at = now(), account_id = COALESCE(account_id, $2) WHERE id = $1`,
    [id, accountId],
  );
}

export async function markSourceNotified(q: Queryable, id: string): Promise<void> {
  await q.query('UPDATE advisor_mail_sources SET notified_at = now() WHERE id = $1', [id]);
}

export async function getSource(q: Queryable, id: string): Promise<MailSource | null> {
  return maybeOne<MailSource>(q, 'SELECT * FROM advisor_mail_sources WHERE id = $1', [id]);
}

export interface MailSourceRow extends MailSource {
  account_name: string | null;
}

export async function listSources(q: Queryable, opts: { status?: MailSourceStatus[] } = {}): Promise<MailSourceRow[]> {
  return many<MailSourceRow>(
    q,
    `SELECT s.*, h.full_name AS account_name
     FROM advisor_mail_sources s LEFT JOIN account_names_hierarchical h ON h.id = s.account_id
     WHERE ($1::text[] IS NULL OR s.status = ANY ($1))
     ORDER BY CASE s.status WHEN 'pending' THEN 0 WHEN 'enabled' THEN 1 ELSE 2 END, s.last_seen_at DESC`,
    [opts.status ?? null],
  );
}

export async function decideSource(
  q: Queryable,
  id: string,
  input: { status: 'enabled' | 'ignored'; account_id?: string | null; label?: string | null; actor: string },
): Promise<MailSource | null> {
  return maybeOne<MailSource>(
    q,
    `UPDATE advisor_mail_sources
     SET status = $2, account_id = COALESCE($3, account_id), label = COALESCE($4, label), decided_by = $5, decided_at = now()
     WHERE id = $1 RETURNING *`,
    [id, input.status, input.account_id ?? null, input.label ?? null, input.actor],
  );
}

/**
 * Enables a source the household already relied on (a statement from it was applied), without asking.
 * Used once when sources are introduced; never downgrades an explicit decision.
 */
export async function enableKnownSource(
  q: Queryable,
  input: { sender: string | null; subject: string; filenames: string[]; messageId: string; accountId: string | null },
): Promise<void> {
  const { source } = await touchSource(q, input);
  if (source.status === 'pending') {
    await q.query(
      `UPDATE advisor_mail_sources SET status = 'enabled', account_id = COALESCE(account_id, $2), decided_by = 'history', decided_at = now(), notified_at = now(), last_used_at = now() WHERE id = $1`,
      [source.id, input.accountId],
    );
  }
}
