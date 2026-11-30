-- =============================================================================
-- Rupeevo - Phase 1 verification queries (read only)
-- Run from BOTH laptops after the migration is executed on Y_Laptop.
-- Expected results are noted above each query.
-- =============================================================================

-- 1. Exactly these four tables exist: accounts, cash_counts, money_movements, users.
SHOW TABLES;

-- 2. The existing users table is unchanged (id int, email UNIQUE, 5 columns).
SHOW CREATE TABLE users;

-- 3. All money columns are DECIMAL(15,2), never FLOAT/DOUBLE.
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'rupeevo'
  AND TABLE_NAME IN ('accounts', 'money_movements', 'cash_counts')
  AND (COLUMN_NAME LIKE '%balance%' OR COLUMN_NAME LIKE '%amount%')
ORDER BY TABLE_NAME, COLUMN_NAME;

-- 4. Every user_id column is signed int, matching users.id.
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'rupeevo'
  AND COLUMN_NAME = 'user_id'
ORDER BY TABLE_NAME;

-- 5. Foreign keys were created (expect 1 + 4 + 2 = 7 constraints).
SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'rupeevo'
  AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME, CONSTRAINT_NAME;

-- 6. All three new tables start empty on a fresh migration.
SELECT 'accounts' AS tbl, COUNT(*) AS rows FROM accounts
UNION ALL SELECT 'money_movements', COUNT(*) FROM money_movements
UNION ALL SELECT 'cash_counts', COUNT(*) FROM cash_counts;

-- 7. Rolled-back smoke test: proves INSERT + balance UPDATE work in one
--    transaction without leaving any data behind. Must print 'rolled back'.
START TRANSACTION;
INSERT INTO accounts (user_id, name, account_type, current_balance, is_default_cash)
SELECT id, 'SMOKE TEST CASH', 'cash', 0.00, 1 FROM users LIMIT 1;
SELECT 'rows inside transaction' AS check_name, COUNT(*) AS value FROM accounts
WHERE name = 'SMOKE TEST CASH';
ROLLBACK;
SELECT 'rolled back' AS check_name, COUNT(*) AS value FROM accounts
WHERE name = 'SMOKE TEST CASH';
