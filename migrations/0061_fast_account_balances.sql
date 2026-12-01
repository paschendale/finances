-- 0061_fast_account_balances.sql
-- account_balances took 3 to 10 seconds on ~20k entries. Two causes, measured on a copy of production:
--
-- 1. JIT: the views' cost estimates (recursive account tree joined by LIKE) pass the JIT thresholds,
--    and compiling ~180 functions took ~3.5 s for a query that reads 27k rows. JIT is switched off for
--    this database (takes effect on new connections). Skipped with a notice when the migration role
--    may not alter the database.
-- 2. With a WHERE on the view (hidden, parent_id, type), the planner put account_check_status on the
--    inner side of a nested loop and recomputed it per row. It is now a MATERIALIZED CTE.
--
-- Same columns and order as 0057, so dependants are untouched.

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'jit left as is: % may not alter the database', current_user;
END $$;

CREATE OR REPLACE VIEW account_balances AS
WITH account_own_data AS (
    SELECT
        a.id,
        COALESCE(SUM(e.amount_base) FILTER (WHERE t.date <= CURRENT_DATE), 0) AS own_balance,
        COALESCE(SUM(e.amount_base) FILTER (WHERE t.date > CURRENT_DATE), 0)  AS future_own_balance,
        MAX(t.date) FILTER (WHERE t.date <= CURRENT_DATE)                      AS own_last_entry_date
    FROM accounts a
    LEFT JOIN entries e ON a.id = e.account_id
    LEFT JOIN transactions t ON e.transaction_id = t.id
    GROUP BY a.id
),
-- Computed once for all accounts: joined inline, the planner re-ran the whole cadence calculation
-- for every account left after a WHERE on this view (26 times for the visible top-level accounts).
check_status AS MATERIALIZED (
    SELECT * FROM account_check_status
),
cleared AS (
    SELECT e.account_id, COALESCE(SUM(e.amount_base), 0) AS cleared_balance
    FROM entries e
    JOIN transactions t ON t.id = e.transaction_id
    JOIN entry_clearings ec ON ec.entry_id = e.id
    WHERE t.date <= CURRENT_DATE
    GROUP BY e.account_id
)
SELECT
    h.id          AS account_id,
    h.full_name   AS account_name,
    h.name        AS leaf_name,
    h.type        AS account_type,
    a.subtype,
    h.parent_id,
    d_data.own_balance        AS own_balance,
    d_data.future_own_balance AS future_own_balance,
    (
        SELECT COALESCE(SUM(desc_data.own_balance), 0)
        FROM account_names_hierarchical d
        JOIN account_own_data desc_data ON d.id = desc_data.id
        WHERE d.full_name = h.full_name
           OR d.full_name LIKE h.full_name || ':%'
    ) AS balance,
    (
        SELECT COALESCE(SUM(desc_data.future_own_balance), 0)
        FROM account_names_hierarchical d
        JOIN account_own_data desc_data ON d.id = desc_data.id
        WHERE d.full_name = h.full_name
           OR d.full_name LIKE h.full_name || ':%'
    ) AS future_balance,
    (
        SELECT MAX(desc_data.own_last_entry_date)
        FROM account_names_hierarchical d
        JOIN account_own_data desc_data ON d.id = desc_data.id
        WHERE d.full_name = h.full_name
           OR d.full_name LIKE h.full_name || ':%'
    ) AS last_entry_date,
    h.icon,
    h.color,
    h.hidden,
    a.last_checked AS last_checked,
    rs.reconciled_through,
    COALESCE(c.cleared_balance, 0) AS cleared_balance,
    cs.check_every_days,
    cs.check_tier,
    cs.check_due_on,
    cs.check_due,
    cs.check_reason,
    cs.moved_since_check
FROM account_names_hierarchical h
JOIN accounts a ON h.id = a.id
LEFT JOIN account_own_data d_data ON h.id = d_data.id
LEFT JOIN account_reconciliation_status rs ON rs.account_id = h.id
LEFT JOIN cleared c ON c.account_id = h.id
LEFT JOIN check_status cs ON cs.account_id = h.id;

GRANT SELECT ON account_balances TO authenticated;
