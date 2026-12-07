ALTER TABLE wallet_transactions
ADD COLUMN IF NOT EXISTS admin_telegram_id VARCHAR(64);
