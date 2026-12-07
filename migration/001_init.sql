CREATE TABLE IF NOT EXISTS players (
    telegram_id VARCHAR(64) PRIMARY KEY,
    username VARCHAR(100),
    first_name VARCHAR(100),
    balance DECIMAL(12, 2) DEFAULT 0.00 NOT NULL CHECK (balance >= 0),
    is_banned BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
    id SERIAL PRIMARY KEY,
    idempotency_key VARCHAR(100) UNIQUE NOT NULL,
    telegram_id VARCHAR(64) NOT NULL REFERENCES players(telegram_id) ON DELETE RESTRICT,
    type VARCHAR(20) NOT NULL CHECK (type IN ('DEPOSIT', 'STAKE_DEDUCT', 'WIN_CREDIT', 'REFUND')),
    amount DECIMAL(12, 2) NOT NULL CHECK (amount > 0),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_telegram_id
ON wallet_transactions (telegram_id, created_at DESC);
