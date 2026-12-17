-- Add WIN_CREDIT to the wallet_transactions type constraint so prize
-- payouts can be recorded as a first-class transaction type.
-- The existing CHECK constraint must be dropped and recreated because
-- PostgreSQL does not support ALTER CONSTRAINT for check constraints.
ALTER TABLE wallet_transactions
DROP CONSTRAINT IF EXISTS wallet_transactions_type_check;

ALTER TABLE wallet_transactions
ADD CONSTRAINT wallet_transactions_type_check
CHECK (type IN ('DEPOSIT', 'STAKE_DEDUCT', 'WIN_CREDIT', 'REFUND'));
