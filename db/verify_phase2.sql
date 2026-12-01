-- Read-only verification for the Phase 2 support-data tables.
-- Run against the rupeevo schema after migration 002.

SHOW TABLES;

-- Every persisted money value must be DECIMAL(15,2). Budget spent is computed
-- from money_movements and intentionally has no stored column.
SELECT table_name, column_name, column_type
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND (
      (table_name = 'budgets' AND column_name = 'monthly_limit')
      OR (table_name = 'savings_goals' AND column_name IN ('target_amount', 'saved_amount'))
      OR (table_name = 'goal_contributions' AND column_name = 'amount')
      OR (table_name = 'recurring_payments' AND column_name = 'amount')
  )
ORDER BY table_name, column_name;

-- Every support table user_id must be signed INT and reference users(id).
SELECT c.table_name, c.column_name, c.column_type,
       k.referenced_table_name, k.referenced_column_name
FROM information_schema.columns AS c
LEFT JOIN information_schema.key_column_usage AS k
  ON k.table_schema = c.table_schema
  AND k.table_name = c.table_name
  AND k.column_name = c.column_name
  AND k.referenced_table_name IS NOT NULL
WHERE c.table_schema = DATABASE()
  AND c.table_name IN (
      'budgets', 'savings_goals', 'goal_contributions',
      'recurring_payments', 'user_profiles', 'user_settings'
  )
  AND c.column_name = 'user_id'
ORDER BY c.table_name;

-- The existing users table must remain the original five-column table.
SELECT COUNT(*) AS users_column_count
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'users';
SHOW COLUMNS FROM users;

-- Expect exactly six support tables, each represented once in this schema.
SELECT COUNT(*) AS support_table_count
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
  AND table_name IN (
      'budgets', 'savings_goals', 'goal_contributions',
      'recurring_payments', 'user_profiles', 'user_settings'
  );
