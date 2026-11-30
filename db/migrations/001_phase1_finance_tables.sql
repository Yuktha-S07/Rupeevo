-- =============================================================================
-- Rupeevo - Phase 1 finance tables  (FINAL - AWAITING APPROVED EXECUTION)
-- =============================================================================
-- Target      : rupeevo schema on TiDB Cloud (MySQL compatible, TiDB 8.5.x)
-- Live check  : only `users` exists today; FK support is ON; users.id is
--               signed INT, so every user_id column below is signed INT too.
--
-- Scope       : creates accounts, money_movements, cash_counts.
--               Contact details (mobile) are intentionally out of scope; the
--               existing users table is NOT modified in any way.
--
-- Execution   : TiDB auto-commits DDL. Each CREATE below is its own boundary;
--               there is no wrapping transaction and no ROLLBACK for DDL.
--
-- Design rules baked into this schema:
--   1. accounts.current_balance is the ONLY source of Total Balance.
--      Total Balance = SUM(current_balance) for the user's active accounts;
--      digital balance = bank + wallet; physical cash = cash.
--   2. money_movements is the ONLY table allowed to change account balances.
--      current_balance starts from opening_balance at account creation; after
--      that only active movements change it.
--   3. amount is always a positive magnitude; `direction` + `movement_type`
--      decide which account gains or loses the money. direction is explicit.
--   4. Edits/deletes are append-only: old rows become status='voided' and a
--      replacement movement is written. The voided row releases its
--      idempotency_key (NULL); the replacement gets replaces_movement_id and
--      a NEW idempotency_key. Nothing is ever silently re-applied.
--   5. idempotency_key (unique per user) blocks duplicate imports/submit retries
--      when a key is supplied; NULL keys are not deduplicated.
--   6. cash_counts is informational ONLY - counted_amount never updates a
--      balance. It is compared with expected_amount for reconciliation.
--   7. DECIMAL(15,2) is used for every money column; no FLOAT/DOUBLE anywhere.
--   8. Every row is scoped by user_id. Account references carry user_id so a
--      movement cannot point at another user's account; the audit link is
--      scoped the same way.
--
-- Reviewer checklist before execution:
--   [x] Y_Laptop and H_Laptop agree: income/expense use direction in/out on
--       account_id; transfer uses direction='out' on account_id and
--       to_account_id for the target (ATM withdrawal = bank -> cash; deposit
--       = cash -> bank); adjustment is an approved correction only. Transfers
--       and adjustments are excluded from income/expense totals.
--   [x] Decision confirmed: wallets ARE included in digital balance
--       (bank + wallet); physical cash is reported separately.
--   [x] Decision confirmed: append-only void-and-replace, not in-place edits.
--   [ ] Backup of `users` exists and has been verified (see backup procedure).
-- =============================================================================

-- TiDB auto-commits DDL; execute each CREATE separately and verify each result.

-- -----------------------------------------------------------------------------
-- 1. accounts - bank accounts, wallets and the one physical cash account
-- -----------------------------------------------------------------------------
CREATE TABLE accounts (
    id              INT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    name            VARCHAR(100) NOT NULL,
    account_type    ENUM('cash', 'bank', 'wallet') NOT NULL,
    institution     VARCHAR(100) NULL,
    masked_number   VARCHAR(20) NULL,          -- never store a full account number
    opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    current_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    currency        CHAR(3) NOT NULL DEFAULT 'INR',
    status          ENUM('active', 'closed') NOT NULL DEFAULT 'active',
    is_default_cash TINYINT(1) NOT NULL DEFAULT 0,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- Generated column: NULL for every normal account, so the UNIQUE index
    -- enforces at most ONE default cash account per user.
    default_cash_key INT GENERATED ALWAYS AS (
        IF(account_type = 'cash' AND is_default_cash = 1, user_id, NULL)
    ) STORED,

    PRIMARY KEY (id),
    UNIQUE KEY uq_accounts_user_id (user_id, id),
    KEY idx_accounts_user_status (user_id, status),
    KEY idx_accounts_user_type_status (user_id, account_type, status),
    UNIQUE KEY uq_one_default_cash_per_user (default_cash_key),
    CONSTRAINT fk_accounts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- -----------------------------------------------------------------------------
-- 2. money_movements - the single source of truth for balance changes
-- -----------------------------------------------------------------------------
-- Effect matrix (only rows with status='active' count toward balances):
--   income     : account_id        += amount   (direction='in')
--   expense    : account_id        -= amount   (direction='out')
--   transfer   : account_id        -= amount , to_account_id += amount
--                (direction='out'; ATM withdrawal = bank -> cash;
--                 deposit = cash -> bank)
--   adjustment : account_id        +/- amount as given by `direction`
--                (used only for an approved cash correction)
-- Transfers and adjustments are NEVER included in income/expense totals.
-- The (user_id, ...) foreign keys below prevent cross-user account references.
CREATE TABLE money_movements (
    id                   BIGINT NOT NULL AUTO_INCREMENT,
    user_id              INT NOT NULL,
    movement_type        ENUM('income', 'expense', 'transfer', 'adjustment') NOT NULL,
    direction            ENUM('in', 'out') NOT NULL,
    amount               DECIMAL(15,2) NOT NULL,
    account_id           INT NOT NULL,          -- source account (or target for income)
    to_account_id        INT NULL,              -- required for transfer only
    title                VARCHAR(150) NOT NULL,
    category             VARCHAR(100) NULL,
    description          VARCHAR(255) NULL,
    payment_method       VARCHAR(30) NULL,      -- UPI, Card, Cash, NEFT, ...
    movement_date        DATE NOT NULL,
    notes                VARCHAR(500) NULL,
    status               ENUM('active', 'voided') NOT NULL DEFAULT 'active',
    replaces_movement_id BIGINT NULL,           -- audit link when editing/voiding
    idempotency_key      VARCHAR(100) NULL,     -- e.g. legacy-tx-42, retry-...
    source_reference     VARCHAR(100) NULL,     -- original UI/import reference
    created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_movement_user_id (user_id, id),
    UNIQUE KEY uq_movement_idempotency (user_id, idempotency_key),
    KEY idx_movements_user_date (user_id, movement_date, status),
    KEY idx_movements_user_type (user_id, movement_type, status),
    KEY idx_movements_user_account (user_id, account_id),
    KEY idx_movements_user_to_account (user_id, to_account_id),
    KEY idx_movements_user_replaces (user_id, replaces_movement_id),
    KEY idx_movements_account (account_id),
    CONSTRAINT fk_movements_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_movements_account FOREIGN KEY (user_id, account_id) REFERENCES accounts (user_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_movements_to_account FOREIGN KEY (user_id, to_account_id) REFERENCES accounts (user_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_movements_replaces FOREIGN KEY (user_id, replaces_movement_id) REFERENCES money_movements (user_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- -----------------------------------------------------------------------------
-- 3. cash_counts - physical cash reconciliation snapshots
-- -----------------------------------------------------------------------------
-- IMPORTANT: counted_amount is a comparison value only. Recording a cash count
-- must NOT change accounts.current_balance and must NOT affect Total Balance.
-- Any real correction is a separate `adjustment` movement in money_movements.
CREATE TABLE cash_counts (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    account_id      INT NOT NULL,               -- must point to the user's cash account
    counted_at      DATETIME NOT NULL,
    counted_amount  DECIMAL(15,2) NOT NULL,
    expected_amount DECIMAL(15,2) NOT NULL,     -- snapshot of current_balance at count time
    denominations   JSON NULL,                  -- preserves the existing UI breakdown
    notes           VARCHAR(500) NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    difference      DECIMAL(15,2) GENERATED ALWAYS AS
                    (counted_amount - expected_amount) STORED,

    PRIMARY KEY (id),
    KEY idx_cash_counts_user_time (user_id, counted_at),
    KEY idx_cash_counts_user_account (user_id, account_id),
    CONSTRAINT fk_cash_counts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cash_counts_account FOREIGN KEY (user_id, account_id) REFERENCES accounts (user_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Note: table-level CHECK constraints (amount > 0, to_account_id IS NOT NULL
-- for transfers) are deliberately left to the service layer so this migration
-- stays compatible across TiDB serverless builds. Add them later only after
-- both laptops confirm the cluster accepts them.
