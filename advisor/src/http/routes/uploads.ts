import { Hono, type Context } from 'hono';
import type { AppContext } from '../../context.js';
import type { Actor } from '../auth.js';
import { createConversation, getConversation } from '../../db/repo/conversations.js';
import { ingestFiles, IngestError } from '../../jobs/ingest-statement.js';
import { maybeOne } from '../../db/client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Env = { Variables: { actor: Actor } };

/**
 * POST /conversations/:id/uploads  (multipart: file[, message])
 * POST /uploads                     (multipart: file[, message][, account_id]) → new conversation
 *
 * With account_id (sent from an account's page) the files are that account's statement: the
 * conversation belongs to the account and the statement is filed under it without guessing.
 */
export function uploadRoutes(ctx: AppContext): Hono<Env> {
  const app = new Hono<Env>();
  const maxBytes = ctx.config.UPLOAD_MAX_MB * 1024 * 1024;

  async function handle(c: Context<Env>, conversationId: string | null) {
    const len = Number(c.req.header('content-length') ?? '0');
    if (len > maxBytes + 4096) return c.json({ error: `upload exceeds ${ctx.config.UPLOAD_MAX_MB} MB` }, 413);
    const body = await c.req.parseBody({ all: true });
    const files = ([] as unknown[]).concat(body['file'] ?? body['files'] ?? []).filter((f): f is File => f instanceof File);
    if (files.length === 0) return c.json({ error: 'no file field' }, 400);
    const message = typeof body['message'] === 'string' ? (body['message'] as string) : '';
    const actor = c.get('actor');
    const rawAccount = typeof body['account_id'] === 'string' ? (body['account_id'] as string) : '';
    let account: { account_id: string; account_name: string } | null = null;
    if (rawAccount) {
      if (!UUID.test(rawAccount)) return c.json({ error: 'account_id must be a uuid' }, 400);
      account = await maybeOne(ctx.db, 'SELECT id AS account_id, full_name AS account_name FROM account_names_hierarchical WHERE id = $1', [rawAccount]);
      if (!account) return c.json({ error: 'account not found' }, 404);
    }

    let convId = conversationId;
    if (!convId) {
      const title = (account ? `Extrato · ${account.account_name}` : message.trim() ? message.trim().replace(/\s+/g, ' ') : files[0]!.name).slice(0, 60);
      const conv = await createConversation(ctx.db, { channel: 'web', title, created_by: actor.id, account_id: account?.account_id ?? null });
      convId = conv.id;
    } else if (!(await getConversation(ctx.db, convId))) {
      return c.json({ error: 'conversation not found' }, 404);
    }

    const buffers: Array<{ buffer: Buffer; filename: string }> = [];
    for (const f of files) {
      const buffer = Buffer.from(await f.arrayBuffer());
      if (buffer.length > maxBytes) return c.json({ error: `${f.name} exceeds ${ctx.config.UPLOAD_MAX_MB} MB` }, 413);
      buffers.push({ buffer, filename: f.name });
    }
    try {
      // One turn for all the files, with the message as the person's text.
      const text = message || (account ? `Extrato atual de ${account.account_name}.` : '');
      const results = await ingestFiles(ctx, buffers, { source: 'upload', conversationId: convId, actor: actor.id, message: text || null, kind: 'interactive', accountId: account?.account_id ?? null });
      return c.json({ conversation_id: convId, statements: results }, 201);
    } catch (err) {
      if (err instanceof IngestError) return c.json({ error: err.message }, err.status as 400);
      throw err;
    }
  }

  app.post('/uploads', (c) => handle(c, null));
  app.post('/conversations/:id/uploads', (c) => handle(c, c.req.param('id')));
  return app;
}
