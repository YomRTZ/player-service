CREATE TABLE IF NOT EXISTS payment_accounts (
    id SERIAL PRIMARY KEY,
    bank_code VARCHAR(20) NOT NULL CHECK (bank_code IN ('CBE', 'DASHEN')),
    bank_name VARCHAR(80) NOT NULL,
    method_type VARCHAR(16) NOT NULL CHECK (method_type IN ('PHONE', 'ACCOUNT')),
    account_label VARCHAR(100) NOT NULL,
    account_value VARCHAR(80) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_accounts_unique_value
ON payment_accounts (bank_code, method_type, account_value);

CREATE INDEX IF NOT EXISTS idx_payment_accounts_active
ON payment_accounts (is_active, bank_code, method_type, sort_order, id);

CREATE TABLE IF NOT EXISTS deposit_requests (
    id SERIAL PRIMARY KEY,
    request_key VARCHAR(120) UNIQUE NOT NULL,
    telegram_id VARCHAR(64) NOT NULL REFERENCES players(telegram_id) ON DELETE RESTRICT,
    payment_account_id INTEGER REFERENCES payment_accounts(id) ON DELETE SET NULL,
    bank_code VARCHAR(20) NOT NULL CHECK (bank_code IN ('CBE', 'DASHEN')),
    bank_name VARCHAR(80) NOT NULL,
    method_type VARCHAR(16) NOT NULL CHECK (method_type IN ('PHONE', 'ACCOUNT')),
    account_label VARCHAR(100) NOT NULL,
    account_value VARCHAR(80) NOT NULL,
    amount DECIMAL(12, 2) NOT NULL CHECK (amount > 0),
    payment_reference VARCHAR(120),
    screenshot_data TEXT,
    screenshot_mime VARCHAR(40),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    rejection_reason VARCHAR(500),
    reviewed_by VARCHAR(64),
    reviewed_at TIMESTAMPTZ,
    wallet_transaction_id INTEGER REFERENCES wallet_transactions(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (payment_reference IS NOT NULL OR screenshot_data IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_deposit_requests_telegram_created
ON deposit_requests (telegram_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_deposit_requests_status_created
ON deposit_requests (status, created_at DESC, id DESC);
