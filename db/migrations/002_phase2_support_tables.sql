-- Rupeevo Phase 2 support-data tables.
-- Requires explicit approval before execution. The existing users table is
-- referenced only; this migration does not alter it.
-- TiDB auto-commits DDL, so execute only after confirming these names are absent.

CREATE TABLE budgets (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    category        VARCHAR(100) NOT NULL,
    period          CHAR(7) NOT NULL,
    monthly_limit   DECIMAL(15,2) NOT NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_budgets_user_category_period (user_id, category, period),
    KEY idx_budgets_user_period (user_id, period),
    CONSTRAINT fk_budgets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE savings_goals (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    name            VARCHAR(150) NOT NULL,
    target_amount   DECIMAL(15,2) NOT NULL,
    saved_amount    DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    deadline        DATE NULL,
    icon            VARCHAR(50) NULL,
    color           VARCHAR(50) NULL,
    status          ENUM('active', 'completed') NOT NULL DEFAULT 'active',
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_savings_goals_user_id (user_id, id),
    KEY idx_savings_goals_user_status (user_id, status),
    CONSTRAINT fk_savings_goals_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE goal_contributions (
    id                  BIGINT NOT NULL AUTO_INCREMENT,
    user_id             INT NOT NULL,
    goal_id             BIGINT NOT NULL,
    amount              DECIMAL(15,2) NOT NULL,
    contribution_date   DATE NOT NULL,
    notes               VARCHAR(500) NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    KEY idx_goal_contributions_user_goal_date (user_id, goal_id, contribution_date),
    CONSTRAINT fk_goal_contributions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_goal_contributions_goal FOREIGN KEY (goal_id) REFERENCES savings_goals (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE recurring_payments (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    name            VARCHAR(150) NOT NULL,
    category        VARCHAR(100) NOT NULL,
    amount          DECIMAL(15,2) NOT NULL,
    frequency       ENUM('weekly', 'monthly', 'yearly') NOT NULL,
    next_due        DATE NOT NULL,
    payment_method  VARCHAR(30) NULL,
    auto_pay        TINYINT(1) NOT NULL DEFAULT 0,
    status          ENUM('upcoming', 'paid', 'overdue') NOT NULL DEFAULT 'upcoming',
    icon            VARCHAR(50) NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    KEY idx_recurring_payments_user_due (user_id, next_due),
    KEY idx_recurring_payments_user_status (user_id, status),
    CONSTRAINT fk_recurring_payments_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE user_profiles (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    mobile          VARCHAR(20) NULL,
    city            VARCHAR(100) NULL,
    bio             VARCHAR(500) NULL,
    avatar_url      VARCHAR(500) NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_user_profiles_user (user_id),
    CONSTRAINT fk_user_profiles_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE user_settings (
    id              BIGINT NOT NULL AUTO_INCREMENT,
    user_id         INT NOT NULL,
    currency        CHAR(3) NOT NULL DEFAULT 'INR',
    week_start      ENUM('monday', 'sunday') NOT NULL DEFAULT 'monday',
    date_format     VARCHAR(30) NOT NULL DEFAULT 'DD MMM YYYY',
    theme           VARCHAR(30) NOT NULL DEFAULT 'light',
    notifications   JSON NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_user_settings_user (user_id),
    CONSTRAINT fk_user_settings_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
