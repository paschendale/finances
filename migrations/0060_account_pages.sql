-- 0060_account_pages.sql
-- Account pages and mail sources.
--
-- 1. advisor_mail_sources: the household decides which mail senders the advisor reads. A source is
--    a sender plus the shape of its subject (digits, dates and month names removed), so one bank's
--    account statement and card bill are separate sources. Mail with a statement-like attachment from
--    a source that is not enabled is never read: it is counted here (status 'pending') and the
--    household is asked once whether to read or ignore it. No conversation is opened for it.
-- 2. advisor_conversations.account_id: conversations started from an account page (and the ones the
--    advisor opens for an account's statements) are listed on that page.

CREATE TABLE IF NOT EXISTS advisor_mail_sources (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender           TEXT NOT NULL,
  subject_key      TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'enabled', 'ignored')),
  account_id       UUID REFERENCES accounts(id) ON DELETE SET NULL,
  label            TEXT,
  sample_subject   TEXT,
  sample_filenames TEXT[] NOT NULL DEFAULT '{}',
  message_ids      TEXT[] NOT NULL DEFAULT '{}',
  message_count    INTEGER NOT NULL DEFAULT 0,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at     TIMESTAMPTZ,
  decided_by       TEXT,
  decided_at       TIMESTAMPTZ,
  notified_at      TIMESTAMPTZ,
  UNIQUE (sender, subject_key)
);

CREATE INDEX IF NOT EXISTS advisor_mail_sources_status_idx ON advisor_mail_sources (status);

ALTER TABLE advisor_conversations ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS advisor_conversations_account_idx ON advisor_conversations (account_id) WHERE account_id IS NOT NULL;

-- Conversations the Gmail watcher opened per account already carry the account in external_ref.
UPDATE advisor_conversations c
SET account_id = substring(c.external_ref FROM 7)::uuid
WHERE c.account_id IS NULL
  AND c.external_ref ~ '^gmail:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = substring(c.external_ref FROM 7)::uuid);

-- Conversations whose statements all belong to one account (uploads, older mail conversations).
UPDATE advisor_conversations c
SET account_id = s.account_id
FROM (
  SELECT conversation_id, (array_agg(DISTINCT account_id))[1] AS account_id
  FROM advisor_statements
  WHERE account_id IS NOT NULL AND conversation_id IS NOT NULL
  GROUP BY conversation_id
  HAVING count(DISTINCT account_id) = 1
) s
WHERE c.id = s.conversation_id AND c.account_id IS NULL;
