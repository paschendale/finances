import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { GmailClient, attachments, header, senderAddress, textBody } from './client.js';
import { isAmazonOrderMail, parseAmazonOrderText } from '../ingest/amazon-mail.js';
import { backfillAmazonOrders, matchAmazonOrders, upsertOrder } from '../jobs/amazon-orders.js';
import { claimEvent, getState, setEventOutcome, setState, recordClaudeCall } from '../db/repo/misc.js';
import { createConversation } from '../db/repo/conversations.js';
import { maybeOne } from '../db/client.js';
import type { Statement } from '../db/types.js';
import { detectInstitution } from '../ingest/detect.js';
import { ingestBuffer } from '../jobs/ingest-statement.js';
import { findWaitingStatements, startPlanningTurn } from '../jobs/background-turns.js';
import { routineGate } from '../jobs/scheduler.js';
import { accountConversationKey, accountConversationTitle, refreshAccountConversationTitle } from './grouping.js';
import { runSingleShot } from '../claude/runner.js';
import { enableKnownSource, markSourceNotified, markSourceUsed, sourceLabel, touchSource, type MailSource } from './sources.js';
import { webAppLink } from '../notify.js';
import { setChannelStatus } from '../http/routes/health.js';
import { scoped } from '../log.js';

const log = scoped('gmail');

const routeSchema = z.object({
  decision: z.enum(['statement', 'invoice', 'ignore']),
  institution: z.string().nullable(),
  kind: z.enum(['account', 'card', 'investment', 'other']),
  reason: z.string(),
});

const STATEMENT_EXT = /\.(ofx|csv|pdf|xlsx|xls)$/i;
const PREFERRED = ['.ofx', '.csv', '.pdf', '.xlsx', '.xls'];

export class GmailSync {
  private client: GmailClient;
  private labelId: string | null | undefined;

  constructor(private readonly ctx: AppContext) {
    const c = ctx.config;
    this.client = new GmailClient({ clientId: c.GMAIL_CLIENT_ID!, clientSecret: c.GMAIL_CLIENT_SECRET!, refreshToken: c.GMAIL_REFRESH_TOKEN! });
  }

  /**
   * One cheap tick: walk history (or the 14-day initial query), route each new message. With
   * `interactive` (a person asked, through a tool) unknown senders are routed right away instead of
   * waiting for the usage gate.
   */
  async tick(opts: { interactive?: { actor: string } } = {}): Promise<{ seen: number; handled: Array<{ id: string; outcome: string; conversation_id: string | null }> }> {
    const handled: Array<{ id: string; outcome: string; conversation_id: string | null }> = [];
    await this.seedSources().catch((err) => log.warn({ err }, 'seeding mail sources failed'));
    const cursor = await getState<{ historyId: string; email?: string }>(this.ctx.db, 'gmail_cursor');
    let ids: string[] = [];
    let nextHistoryId: string;
    try {
      if (cursor?.historyId) {
        const r = await this.client.messagesSince(cursor.historyId);
        if (r) {
          ids = r.ids;
          nextHistoryId = r.historyId;
        } else {
          log.warn('history id expired; resyncing with a query');
          const prof = await this.client.profile();
          ids = await this.client.listMessageIds(`has:attachment newer_than:${this.ctx.config.GMAIL_LOOKBACK_DAYS}d`);
          nextHistoryId = prof.historyId;
        }
      } else {
        const prof = await this.client.profile();
        ids = await this.client.listMessageIds(`has:attachment newer_than:${this.ctx.config.GMAIL_LOOKBACK_DAYS}d`);
        nextHistoryId = prof.historyId;
        await setState(this.ctx.db, 'gmail_cursor', { historyId: nextHistoryId, email: prof.emailAddress, at: new Date().toISOString() });
      }
      setChannelStatus({ name: 'gmail', enabled: true, ok: true, detail: `cursor ${nextHistoryId}, ${ids.length} new` });
    } catch (err) {
      setChannelStatus({ name: 'gmail', enabled: true, ok: false, detail: (err as Error).message.slice(0, 200) });
      throw err;
    }

    // A claim without an outcome after a while means the daemon died mid-message (a redeploy). Those
    // ids may have left the history window already, so they are taken again by id here.
    const stale = await this.ctx.db.query<{ external_id: string }>(
      `DELETE FROM advisor_events WHERE source = 'gmail' AND outcome IS NULL AND created_at < now() - interval '10 minutes' RETURNING external_id`,
    );
    for (const row of stale.rows) if (!ids.includes(row.external_id)) ids.push(row.external_id);
    if (stale.rowCount) log.warn({ ids: stale.rows.map((r) => r.external_id) }, 'retaking mails left half-done');

    for (const id of ids) {
      if (!(await claimEvent(this.ctx.db, { source: 'gmail', external_id: id, kind: 'message' }))) continue;
      try {
        const r = await this.processMessage(id, opts.interactive ? { interactive: true, actor: opts.interactive.actor } : undefined);
        log.info({ id, outcome: r.outcome }, 'gmail message handled');
        await setEventOutcome(this.ctx.db, 'gmail', id, r.outcome);
        handled.push({ id, ...r });
      } catch (err) {
        log.error({ err, id }, 'gmail message failed');
        await setEventOutcome(this.ctx.db, 'gmail', id, `error: ${(err as Error).message.slice(0, 200)}`);
        handled.push({ id, outcome: `error: ${(err as Error).message.slice(0, 200)}`, conversation_id: null });
      }
    }
    await setState(this.ctx.db, 'gmail_cursor', { ...(cursor ?? {}), historyId: nextHistoryId, at: new Date().toISOString() });
    return { seen: ids.length, handled };
  }

  /** Mails matching a Gmail query, with their attachment names (for "is the card statement there?"). */
  async search(query: string, limit = 20): Promise<Array<{ id: string; date: string | null; from: string | null; subject: string; attachments: string[]; institution: string | null; kind: string | null; claimed: boolean }>> {
    const ids = (await this.client.listMessageIds(query)).slice(0, limit);
    const out = [];
    for (const id of ids) {
      const m = await this.client.getMessage(id);
      const from = senderAddress(header(m, 'From'));
      const subject = header(m, 'Subject') ?? '';
      const atts = attachments(m).map((a) => a.filename);
      const stmt = atts.find((f) => STATEMENT_EXT.test(f));
      const det = stmt ? detectInstitution({ filename: stmt, sender: from, subject }) : null;
      const claimed = await this.ctx.db.query('SELECT 1 FROM advisor_events WHERE source = $1 AND external_id = $2', ['gmail', id]);
      out.push({ id, date: header(m, 'Date') ?? null, from, subject, attachments: atts, institution: det?.institution ?? null, kind: det?.kind ?? null, claimed: (claimed.rowCount ?? 0) > 0 });
    }
    return out;
  }

  /**
   * Picks up one mail on request (a person asked for it, so the planning turn starts right away as an
   * interactive turn instead of waiting for the gated background job). A mail already handled is
   * processed again only with `force`.
   */
  async ingestMessage(id: string, opts: { actor: string; force?: boolean; plan?: boolean }): Promise<{ outcome: string; conversation_id: string | null }> {
    const claimed = await claimEvent(this.ctx.db, { source: 'gmail', external_id: id, kind: 'message', payload: { manual: opts.actor } });
    if (!claimed && !opts.force) {
      const prev = await this.ctx.db.query<{ payload: unknown }>('SELECT payload FROM advisor_events WHERE source = $1 AND external_id = $2', ['gmail', id]);
      return { outcome: `already handled: ${JSON.stringify(prev.rows[0]?.payload ?? {})}`, conversation_id: null };
    }
    const r = await this.processMessage(id, { interactive: true, actor: opts.actor });
    await setEventOutcome(this.ctx.db, 'gmail', id, r.outcome);
    if (r.conversation_id && opts.plan !== false) {
      // Plan right away, together with whatever else of that account is still waiting.
      const waiting = await findWaitingStatements(this.ctx, r.conversation_id);
      if (waiting.length > 0) void startPlanningTurn(this.ctx, r.conversation_id, waiting, { actor: opts.actor, kind: 'interactive' });
    }
    return r;
  }

  private async processMessage(id: string, turn?: { interactive: true; actor: string }): Promise<{ outcome: string; conversation_id: string | null }> {
    const done = (outcome: string, conversation_id: string | null = null) => ({ outcome, conversation_id });
    const m = await this.client.getMessage(id);
    const from = senderAddress(header(m, 'From'));
    const subject = header(m, 'Subject') ?? '';
    const amazon = isAmazonOrderMail(from, subject);
    if (amazon) {
      const order = parseAmazonOrderText(textBody(m) ?? '', amazon);
      if (!order) return done(`amazon ${amazon} mail not readable`);
      await upsertOrder(this.ctx, order, mailDate(m), id);
      void matchAmazonOrders(this.ctx).catch((err) => log.warn({ err }, 'amazon matching failed'));
      return done(`amazon ${amazon} ${order.order_ref}: ${order.items.length} items, total ${order.total ?? '?'}`);
    }
    const atts = attachments(m).filter((a) => STATEMENT_EXT.test(a.filename));
    if (atts.length === 0) return done('no statement attachments');

    // Only sources the household switched on are read. A person asking for this one mail (turn) reads
    // it anyway. Anything else is counted and the household is asked once; no Claude call, no
    // conversation.
    const { source, created } = await touchSource(this.ctx.db, { sender: from, subject, filenames: atts.map((a) => a.filename), messageId: id });
    if (!turn && source.status === 'ignored') return done(`ignored (source ${source.id} switched off)`);
    if (!turn && source.status !== 'enabled') {
      if (created || !source.notified_at) await this.announceSource(source);
      return done(`waiting: source ${source.id} not enabled`);
    }

    let det = detectInstitution({ filename: atts[0]!.filename, sender: from, subject });
    let decision: 'statement' | 'invoice' | 'ignore' = det.institution ? 'statement' : 'ignore';
    if (!det.institution) {
      // Unknown sender with a statement-like attachment: ask Sonnet (routine → gated).
      const gate = await routineGate(this.ctx);
      if (!gate.open && !turn) {
        // Leave the event unclaimed-equivalent: record outcome and let a later tick retry by deleting the claim.
        await this.ctx.db.query('DELETE FROM advisor_events WHERE source = $1 AND external_id = $2', ['gmail', id]);
        return done(`deferred: gate closed (${gate.reason})`);
      }
      const routed = await this.route({ from, subject, filenames: atts.map((a) => a.filename), snippet: (m as { snippet?: string }).snippet ?? '' });
      decision = routed.decision;
      det = { institution: routed.institution, kind: routed.kind };
    }
    if (decision !== 'statement') return done(`ignored (${decision})`);

    // Prefer OFX; the other formats of the same statement (banks attach OFX + CSV + PDF of one
    // period) are only ingested when the preferred one yields no lines. The conversation is picked
    // once the first file is parsed, so every statement of one account lands in the same one; the
    // planning turn starts later (gated job, "Planejar agora" or the manual pick-up).
    const sorted = [...atts].sort((a, b) => PREFERRED.indexOf(path.extname(a.filename).toLowerCase()) - PREFERRED.indexOf(path.extname(b.filename).toLowerCase()));
    const actor = turn ? turn.actor : 'gmail';
    const results: string[] = [];
    let conversationId: string | null = null;
    let primaryLines = 0;
    for (const [i, a] of sorted.entries()) {
      if (i > 0 && primaryLines > 0) {
        results.push(`${a.filename}:skipped (same statement as ${sorted[0]!.filename})`);
        continue;
      }
      const buf = await this.client.getAttachment(id, a.attachmentId);
      const r = await ingestBuffer(this.ctx, {
        buffer: buf,
        filename: a.filename,
        source: 'gmail',
        conversationId,
        resolveConversation: (s) => this.accountConversation(s, actor),
        actor,
        kind: turn ? 'interactive' : 'background',
        gmailMessageId: id,
        sender: from,
        subject,
        startTurn: false,
      });
      conversationId = r.conversation_id;
      results.push(`${a.filename}:${r.status}:${r.line_count}`);
      if (i === 0) primaryLines = r.line_count;
    }
    if (!conversationId) return done('no file ingested');
    const conv = await maybeOne<{ account_id: string | null }>(this.ctx.db, 'SELECT account_id FROM advisor_conversations WHERE id = $1', [conversationId]);
    await markSourceUsed(this.ctx.db, source.id, conv?.account_id ?? null);
    const title = await refreshAccountConversationTitle(this.ctx.db, conversationId);
    if (title) this.ctx.bus.emitConversation(conversationId, { type: 'conversation', field: 'title', value: title });
    await this.label(id);
    this.ctx.bus.emitGlobal({ type: 'statement', statementId: conversationId, conversationId, status: 'received' });
    return done(`ingested ${results.join(', ')}`, conversationId);
  }

  /** One short Discord message per new sender: read it or ignore it, on the Sources page. */
  private async announceSource(source: MailSource): Promise<void> {
    const files = source.sample_filenames.slice(0, 2).join(', ');
    await this.ctx.notifier.action({
      key: `source:${source.id}`,
      title: `Email novo: ${sourceLabel(source)}`,
      lines: [source.sample_subject ?? '', files ? `Anexo: ${files}` : '', 'Leio esses emails ou ignoro?'].filter(Boolean),
      link: webAppLink(this.ctx.config.WEB_APP_URL, { view: 'accounts', tab: 'sources' }),
    });
    await markSourceNotified(this.ctx.db, source.id);
  }

  /**
   * Reads what already arrived from a source that was just enabled. Statements land in their account's
   * conversation and wait for the background planning job, as mail does.
   */
  async readSource(source: MailSource, actor: string): Promise<{ read: number; outcomes: string[] }> {
    const outcomes: string[] = [];
    for (const mid of [...source.message_ids].reverse()) {
      const r = await this.ingestMessage(mid, { actor, force: true, plan: false }).catch((err: Error) => ({ outcome: `error: ${err.message}`, conversation_id: null }));
      outcomes.push(r.outcome);
    }
    return { read: source.message_ids.length, outcomes };
  }

  /**
   * Once, when mail sources are introduced: senders whose statements were already applied are enabled
   * without asking (the household relied on them), so only new senders are asked about.
   */
  async seedSources(): Promise<number> {
    if (await getState(this.ctx.db, 'mail_sources_seeded')) return 0;
    const rows = await this.ctx.db.query<{ gmail_message_id: string; account_id: string | null }>(
      `SELECT DISTINCT ON (gmail_message_id) gmail_message_id, account_id FROM advisor_statements
       WHERE gmail_message_id IS NOT NULL AND status = 'applied' ORDER BY gmail_message_id, created_at DESC`,
    );
    let n = 0;
    for (const r of rows.rows) {
      try {
        const m = await this.client.getMessage(r.gmail_message_id);
        await enableKnownSource(this.ctx.db, {
          sender: senderAddress(header(m, 'From')),
          subject: header(m, 'Subject') ?? '',
          filenames: attachments(m).map((a) => a.filename),
          messageId: r.gmail_message_id,
          accountId: r.account_id,
        });
        n++;
      } catch (err) {
        log.warn({ err, id: r.gmail_message_id }, 'could not read a past statement mail while seeding sources');
      }
    }
    // Senders whose mail was read but never applied (share-lending notes, unknown cards…) are listed as
    // pending on the Sources page, without a Discord message each.
    const past = await this.ctx.db.query<{ gmail_message_id: string }>(
      `SELECT DISTINCT gmail_message_id FROM advisor_statements s
       WHERE gmail_message_id IS NOT NULL AND status <> 'applied'
         AND NOT EXISTS (SELECT 1 FROM advisor_statements a WHERE a.gmail_message_id = s.gmail_message_id AND a.status = 'applied')`,
    );
    for (const r of past.rows) {
      try {
        const m = await this.client.getMessage(r.gmail_message_id);
        const { source } = await touchSource(this.ctx.db, {
          sender: senderAddress(header(m, 'From')),
          subject: header(m, 'Subject') ?? '',
          filenames: attachments(m).filter((a) => STATEMENT_EXT.test(a.filename)).map((a) => a.filename),
          messageId: r.gmail_message_id,
        });
        if (source.status === 'pending') await markSourceNotified(this.ctx.db, source.id);
      } catch (err) {
        log.warn({ err, id: r.gmail_message_id }, 'could not read a past mail while seeding sources');
      }
    }
    await setState(this.ctx.db, 'mail_sources_seeded', { at: new Date().toISOString(), messages: n, pending_seen: past.rowCount });
    log.info({ messages: n }, 'mail sources seeded from applied statements');
    return n;
  }

  /** Reads the Amazon order mails of the last `days` days (first run); later ones arrive through tick(). */
  async backfillAmazon(days: number): Promise<{ orders: number }> {
    return backfillAmazonOrders(
      this.ctx,
      days,
      async (q) => {
        const out = [];
        for (const id of await this.client.listMessageIds(q, 500)) {
          const m = await this.client.getMessage(id);
          out.push({ id, sender: senderAddress(header(m, 'From')), subject: header(m, 'Subject') ?? '', date: mailDate(m), text: textBody(m) });
        }
        return out;
      },
      (m) => {
        const kind = isAmazonOrderMail(m.sender, m.subject);
        return kind ? parseAmazonOrderText(m.text ?? '', kind) : null;
      },
    );
  }

  /** The active conversation of this statement's account (every period of an account is read in one place), or a new one. */
  private async accountConversation(s: Statement, actor: string): Promise<string> {
    const key = accountConversationKey(s);
    const open = await maybeOne<{ id: string }>(
      this.ctx.db,
      `SELECT c.id FROM advisor_conversations c
       WHERE c.channel = 'system' AND c.external_ref = $1 AND c.status = 'active'
       ORDER BY c.created_at DESC LIMIT 1`,
      [key],
    );
    if (open) return open.id;
    const conv = await createConversation(this.ctx.db, { channel: 'system', title: accountConversationTitle(s, []), external_ref: key, created_by: actor, account_id: s.account_id ?? null });
    return conv.id;
  }

  private async label(messageId: string): Promise<void> {
    if (this.labelId === undefined) this.labelId = await this.client.ensureLabel('finances/processed');
    if (this.labelId) await this.client.addLabel(messageId, this.labelId);
  }

  private async route(input: { from: string | null; subject: string; filenames: string[]; snippet: string }): Promise<z.infer<typeof routeSchema>> {
    const system = await fs.readFile(path.join(this.ctx.promptsDir, 'route-mail.system.md'), 'utf8');
    const schema = JSON.parse(await fs.readFile(path.join(this.ctx.promptsDir, 'route-mail.schema.json'), 'utf8')) as Record<string, unknown>;
    const started = new Date();
    try {
      const r = await runSingleShot({ bin: this.ctx.config.CLAUDE_BIN, systemPrompt: system, jsonSchema: schema, input, model: this.ctx.config.ROUTINE_MODEL, timeoutMs: this.ctx.config.SINGLE_SHOT_TIMEOUT_MS });
      await recordClaudeCall(this.ctx.db, { conversation_id: null, claude_session_id: r.sessionId, mode: 'single', model: this.ctx.config.ROUTINE_MODEL, started_at: started, duration_ms: r.durationMs, exit_code: r.exitCode, usage: r.usage, cost_usd: r.costUsd, error: null });
      const parsed = routeSchema.safeParse(r.value);
      if (parsed.success) return parsed.data;
      log.warn({ issues: parsed.error.issues }, 'route-mail output invalid; ignoring message');
      return { decision: 'ignore', institution: null, kind: 'other', reason: 'invalid routing output' };
    } catch (err) {
      await recordClaudeCall(this.ctx.db, { conversation_id: null, claude_session_id: null, mode: 'single', model: this.ctx.config.ROUTINE_MODEL, started_at: started, duration_ms: Date.now() - started.getTime(), exit_code: null, usage: null, cost_usd: null, error: (err as Error).message });
      throw err;
    }
  }
}

/** When the mail arrived (Gmail's internal date), else its Date header, else now. */
function mailDate(m: import('./client.js').GmailMessage): Date {
  if (m.internalDate) return new Date(Number(m.internalDate));
  const h = header(m, 'Date');
  const d = h ? new Date(h) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
