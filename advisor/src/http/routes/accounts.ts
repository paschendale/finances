import { Hono } from 'hono';
import type { AppContext } from '../../context.js';
import type { Actor } from '../auth.js';
import { many } from '../../db/client.js';
import { reconciliationDetail, reconciliationHistory } from '../../plan/reconcile.js';
import { z } from 'zod';
import { accountConversations, accountMonths, accountSources, attentionItems, lastMonths, moneyAccounts, workingAccounts } from '../../accounts/pages.js';
import { decideSource, getSource, listSources } from '../../gmail/sources.js';

type Env = { Variables: { actor: Actor } };

/** Read endpoints the web app uses for the Accounts cards and Ledger glyph details. */
export function accountRoutes(ctx: AppContext): Hono<Env> {
  const app = new Hono<Env>();

  app.get('/accounts/reconciliation-status', async (c) => {
    const rows = await many(
      ctx.db,
      `SELECT s.*, h.full_name AS account_name, a.last_checked FROM account_reconciliation_status s
       JOIN account_names_hierarchical h ON h.id = s.account_id JOIN accounts a ON a.id = s.account_id
       ORDER BY h.full_name`,
    );
    return c.json(rows);
  });

  app.get('/accounts/:id/reconciliations', async (c) => c.json(await reconciliationHistory(ctx.db, c.req.param('id'), Number(c.req.query('limit') ?? 12))));

  app.get('/reconciliations/:id', async (c) => {
    const r = await reconciliationDetail(ctx.db, c.req.param('id'));
    if (!r) return c.json({ error: 'not found' }, 404);
    return c.json(r);
  });

  /** Accounts page: what needs the household, and every money account with its last months. */
  app.get('/accounts/overview', async (c) => {
    const months = lastMonths(today(ctx.config.TZ), clampMonths(c.req.query('months'), 6));
    const [accounts, attention, working] = await Promise.all([moneyAccounts(ctx.db), attentionItems(ctx.db), workingAccounts(ctx.db, ctx.sessions.busyConversations())]);
    const byAccount = await accountMonths(ctx.db, accounts.map((a) => a.account_id), months);
    return c.json({ months, attention, accounts: accounts.map((a) => ({ ...a, months: byAccount.get(a.account_id) ?? [], working: working.get(a.account_id) ?? [] })) });
  });

  /** One account's page: months with their statements, reconciliation and plans; its to-dos, sources and conversations. */
  app.get('/accounts/:id/page', async (c) => {
    const id = c.req.param('id');
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: 'bad id' }, 400);
    const [account] = await moneyAccounts(ctx.db, id);
    if (!account) return c.json({ error: 'not found' }, 404);
    const months = lastMonths(today(ctx.config.TZ), clampMonths(c.req.query('months'), 12));
    const [byAccount, attention, conversations, sources, working] = await Promise.all([
      accountMonths(ctx.db, [id], months),
      attentionItems(ctx.db, { accountId: id }),
      accountConversations(ctx.db, id),
      accountSources(ctx.db, id),
      workingAccounts(ctx.db, ctx.sessions.busyConversations()),
    ]);
    return c.json({ account, months: byAccount.get(id) ?? [], attention, conversations, sources, working: working.get(id) ?? [] });
  });

  app.get('/sources', async (c) => c.json(await listSources(ctx.db)));

  const decideSchema = z.object({ status: z.enum(['enabled', 'ignored']), account_id: z.string().uuid().nullable().optional(), label: z.string().max(80).nullable().optional() });
  /** Switches a mail source on (and reads what already arrived from it) or off. */
  app.post('/sources/:id', async (c) => {
    const body = decideSchema.parse(await c.req.json());
    const before = await getSource(ctx.db, c.req.param('id'));
    if (!before) return c.json({ error: 'not found' }, 404);
    const actor = c.get('actor');
    const source = await decideSource(ctx.db, before.id, { ...body, actor: actor.id });
    let read: { read: number; outcomes: string[] } | null = null;
    if (source && body.status === 'enabled' && before.status !== 'enabled' && ctx.gmail && source.message_ids.length) {
      read = await ctx.gmail.readSource(source, actor.id);
    }
    return c.json({ source, read });
  });

  app.get('/stats', async (c) => {
    const row = await many(
      ctx.db,
      `SELECT (SELECT count(*) FROM advisor_plans WHERE status = 'pending_approval')::int AS pending_plans,
              (SELECT count(*) FROM advisor_conversations WHERE status = 'active')::int AS active_conversations,
              (SELECT count(*) FROM advisor_statements WHERE status IN ('received','parsed'))::int AS statements_waiting`,
    );
    return c.json(row[0] ?? {});
  });

  return app;
}

function today(tz: string): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: tz });
}

function clampMonths(raw: string | undefined, fallback: number): number {
  const n = Number(raw ?? fallback);
  return Number.isFinite(n) ? Math.min(24, Math.max(1, Math.round(n))) : fallback;
}
