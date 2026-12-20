INSERT INTO payment_accounts (
    bank_code,
    bank_name,
    method_type,
    account_label,
    account_value,
    is_active,
    sort_order
)
VALUES
    ('CBE', 'CBE (Commercial Bank of Ethiopia)', 'ACCOUNT', 'CBE Account', '0000000000000', TRUE, 0),
    ('CBE', 'CBE (Commercial Bank of Ethiopia)', 'PHONE', 'CBE Phone', '+251 9XX XXX XXX', TRUE, 1),
    ('DASHEN', 'Dashen Bank', 'ACCOUNT', 'Dashen Bank Account', '0000000000000', TRUE, 0),
    ('DASHEN', 'Dashen Bank', 'PHONE', 'Dashen Bank Phone', '+251 9XX XXX XXX', TRUE, 1)
ON CONFLICT (bank_code, method_type, account_value) DO NOTHING;
