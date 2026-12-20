'use strict';

const pool = require('../config/database');

function mapPaymentAccount(row) {
  return {
    id: row.id,
    bankCode: row.bank_code,
    bankName: row.bank_name,
    methodType: row.method_type,
    accountLabel: row.account_label,
    accountValue: row.account_value,
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order),
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDepositRequest(row, { includeScreenshot = false, includePlayer = false } = {}) {
  const mapped = {
    id: row.id,
    telegramId: row.telegram_id,
    paymentAccountId: row.payment_account_id,
    bankCode: row.bank_code,
    bankName: row.bank_name,
    methodType: row.method_type,
    accountLabel: row.account_label,
    accountValue: row.account_value,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    paymentReference: row.payment_reference || null,
    hasScreenshot: Boolean(row.has_screenshot ?? row.screenshot_data),
    screenshotMime: row.screenshot_mime || null,
    status: row.status,
    rejectionReason: row.rejection_reason || null,
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    walletTransactionId: row.wallet_transaction_id || null,
    createdAt: row.created_at,
  };

  if (includeScreenshot) {
    mapped.screenshotData = row.screenshot_data || null;
  }
  if (includePlayer) {
    mapped.playerFirstName = row.first_name || 'Player';
    mapped.playerUsername = row.username || null;
    mapped.playerPhoneNumber = row.phone_number || null;
    mapped.playerBalance = row.balance === undefined ? null : Number(row.balance);
  }
  return mapped;
}

async function listPaymentAccounts({ activeOnly = false } = {}) {
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const result = await pool.query(
    `SELECT id, bank_code, bank_name, method_type, account_label, account_value,
            is_active, sort_order, created_by, created_at, updated_at
     FROM payment_accounts
     ${where}
     ORDER BY bank_code ASC, method_type ASC, sort_order ASC, id ASC`
  );
  return result.rows.map(mapPaymentAccount);
}

async function getPaymentAccountById(id) {
  const result = await pool.query(
    `SELECT id, bank_code, bank_name, method_type, account_label, account_value,
            is_active, sort_order, created_by, created_at, updated_at
     FROM payment_accounts
     WHERE id = $1`,
    [id]
  );
  return result.rowCount ? mapPaymentAccount(result.rows[0]) : null;
}

async function createPaymentAccount({
  bankCode,
  bankName,
  methodType,
  accountLabel,
  accountValue,
  isActive = true,
  sortOrder = 0,
  createdBy = null,
}) {
  try {
    const result = await pool.query(
      `INSERT INTO payment_accounts
         (bank_code, bank_name, method_type, account_label, account_value, is_active, sort_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, bank_code, bank_name, method_type, account_label, account_value,
                 is_active, sort_order, created_by, created_at, updated_at`,
      [bankCode, bankName, methodType, accountLabel, accountValue, isActive, sortOrder, createdBy]
    );
    return mapPaymentAccount(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      const conflict = new Error('This bank phone number or account number already exists.');
      conflict.code = 'DUPLICATE_PAYMENT_ACCOUNT';
      throw conflict;
    }
    throw error;
  }
}

async function updatePaymentAccount(id, updates) {
  const columnMap = {
    bankCode: 'bank_code',
    bankName: 'bank_name',
    methodType: 'method_type',
    accountLabel: 'account_label',
    accountValue: 'account_value',
    isActive: 'is_active',
    sortOrder: 'sort_order',
  };

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(columnMap)) {
    if (updates[key] !== undefined) {
      values.push(updates[key]);
      fields.push(`${column} = $${values.length}`);
    }
  }
  if (!fields.length) {
    return getPaymentAccountById(id);
  }

  values.push(id);
  try {
    const result = await pool.query(
      `UPDATE payment_accounts
       SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${values.length}
       RETURNING id, bank_code, bank_name, method_type, account_label, account_value,
                 is_active, sort_order, created_by, created_at, updated_at`,
      values
    );
    if (!result.rowCount) {
      const notFound = new Error('Payment account not found.');
      notFound.code = 'PAYMENT_ACCOUNT_NOT_FOUND';
      throw notFound;
    }
    return mapPaymentAccount(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      const conflict = new Error('This bank phone number or account number already exists.');
      conflict.code = 'DUPLICATE_PAYMENT_ACCOUNT';
      throw conflict;
    }
    throw error;
  }
}

async function deletePaymentAccount(id) {
  const result = await pool.query(
    'DELETE FROM payment_accounts WHERE id = $1 RETURNING id',
    [id]
  );
  if (!result.rowCount) {
    const notFound = new Error('Payment account not found.');
    notFound.code = 'PAYMENT_ACCOUNT_NOT_FOUND';
    throw notFound;
  }
  return { deleted: true, id: result.rows[0].id };
}

async function createDepositRequest({
  requestKey,
  telegramId,
  paymentAccountId,
  staticAccount = null,
  amount,
  paymentReference,
  screenshotData,
  screenshotMime,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const playerResult = await client.query(
      'SELECT telegram_id, is_banned FROM players WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );
    if (!playerResult.rowCount) {
      const err = new Error('Player account not found.');
      err.code = 'PLAYER_NOT_FOUND';
      throw err;
    }
    if (playerResult.rows[0].is_banned) {
      const err = new Error('This account cannot submit deposit requests.');
      err.code = 'PLAYER_BANNED';
      throw err;
    }

    const existing = await client.query(
      `SELECT id, telegram_id, payment_account_id, bank_code, bank_name, method_type,
              account_label, account_value, amount, payment_reference,
              (screenshot_data IS NOT NULL) AS has_screenshot, screenshot_mime,
              status, rejection_reason, reviewed_by, reviewed_at, wallet_transaction_id, created_at
       FROM deposit_requests
       WHERE request_key = $1`,
      [requestKey]
    );
    if (existing.rowCount) {
      const row = existing.rows[0];
      const existingAmount = row.amount === null || row.amount === undefined ? null : Number(row.amount);
      if (row.telegram_id !== telegramId || existingAmount !== amount) {
        const conflict = new Error('This deposit request ID was already used.');
        conflict.code = 'IDEMPOTENCY_CONFLICT';
        throw conflict;
      }
      await client.query('COMMIT');
      return { deposit: mapDepositRequest(row), duplicate: true };
    }

    let account = null;
    if (paymentAccountId) {
      const accountResult = await client.query(
        `SELECT id, bank_code, bank_name, method_type, account_label, account_value, is_active
         FROM payment_accounts
         WHERE id = $1`,
        [paymentAccountId]
      );
      if (!accountResult.rowCount) {
        const err = new Error('Selected payment account was not found.');
        err.code = 'PAYMENT_ACCOUNT_NOT_FOUND';
        throw err;
      }
      account = accountResult.rows[0];
      if (!account.is_active) {
        const err = new Error('This payment account is no longer active. Please pick another one.');
        err.code = 'PAYMENT_ACCOUNT_INACTIVE';
        throw err;
      }
    } else if (staticAccount) {
      const matchResult = await client.query(
        `SELECT id, bank_code, bank_name, method_type, account_label, account_value, is_active
         FROM payment_accounts
         WHERE bank_code = $1 AND method_type = $2 AND account_value = $3
         LIMIT 1`,
        [staticAccount.bankCode, staticAccount.methodType, staticAccount.accountValue]
      );
      if (matchResult.rowCount) {
        account = matchResult.rows[0];
      } else {
        account = {
          id: null,
          bank_code: staticAccount.bankCode,
          bank_name: staticAccount.bankName,
          method_type: staticAccount.methodType,
          account_label: staticAccount.accountLabel,
          account_value: staticAccount.accountValue,
        };
      }
    } else {
      const err = new Error('Selected payment account was not found.');
      err.code = 'PAYMENT_ACCOUNT_NOT_FOUND';
      throw err;
    }

    const inserted = await client.query(
      `INSERT INTO deposit_requests (
         request_key, telegram_id, payment_account_id,
         bank_code, bank_name, method_type, account_label, account_value,
         amount, payment_reference, screenshot_data, screenshot_mime
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id, telegram_id, payment_account_id, bank_code, bank_name, method_type,
                 account_label, account_value, amount, payment_reference,
                 (screenshot_data IS NOT NULL) AS has_screenshot, screenshot_mime,
                 status, rejection_reason, reviewed_by, reviewed_at, wallet_transaction_id, created_at`,
      [
        requestKey,
        telegramId,
        account.id,
        account.bank_code,
        account.bank_name,
        account.method_type,
        account.account_label,
        account.account_value,
        amount,
        paymentReference,
        screenshotData,
        screenshotMime,
      ]
    );

    await client.query('COMMIT');
    return { deposit: mapDepositRequest(inserted.rows[0]), duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listPlayerDepositRequests(telegramId, limit = 20) {
  const result = await pool.query(
    `SELECT id, telegram_id, payment_account_id, bank_code, bank_name, method_type,
            account_label, account_value, amount, payment_reference,
            (screenshot_data IS NOT NULL) AS has_screenshot, screenshot_mime,
            status, rejection_reason, reviewed_by, reviewed_at, wallet_transaction_id, created_at
     FROM deposit_requests
     WHERE telegram_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [telegramId, limit]
  );
  return result.rows.map((row) => mapDepositRequest(row));
}

async function getPlayerDepositRequestById(telegramId, id) {
  const result = await pool.query(
    `SELECT id, telegram_id, payment_account_id, bank_code, bank_name, method_type,
            account_label, account_value, amount, payment_reference,
            screenshot_data, (screenshot_data IS NOT NULL) AS has_screenshot, screenshot_mime,
            status, rejection_reason, reviewed_by, reviewed_at, wallet_transaction_id, created_at
     FROM deposit_requests
     WHERE id = $1 AND telegram_id = $2`,
    [id, telegramId]
  );
  if (!result.rowCount) {
    const err = new Error('Deposit request not found.');
    err.code = 'DEPOSIT_NOT_FOUND';
    throw err;
  }
  return mapDepositRequest(result.rows[0], { includeScreenshot: true });
}

async function listAdminDepositRequests({ status = null, search = '' } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    params.push(status);
    conditions.push(`d.status = $${params.length}`);
  }
  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    params.push(`%${trimmedSearch}%`);
    const p = `$${params.length}`;
    const idCandidate = trimmedSearch.replace(/^#/, '');
    const idClause = /^\d+$/.test(idCandidate)
      ? `OR CAST(d.id AS TEXT) = $${params.push(idCandidate)}`
      : '';
    conditions.push(`(
      d.telegram_id ILIKE ${p}
      OR COALESCE(p.first_name, '') ILIKE ${p}
      OR COALESCE(p.username, '') ILIKE ${p}
      OR COALESCE(d.payment_reference, '') ILIKE ${p}
      OR d.account_value ILIKE ${p}
      OR d.bank_code ILIKE ${p}
      OR d.bank_name ILIKE ${p}
      ${idClause}
    )`);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await pool.query(
    `SELECT d.id, d.telegram_id, d.payment_account_id, d.bank_code, d.bank_name, d.method_type,
            d.account_label, d.account_value, d.amount, d.payment_reference,
            (d.screenshot_data IS NOT NULL) AS has_screenshot, d.screenshot_mime,
            d.status, d.rejection_reason, d.reviewed_by, d.reviewed_at, d.wallet_transaction_id, d.created_at,
            p.first_name, p.username, p.phone_number, p.balance
     FROM deposit_requests d
     JOIN players p ON p.telegram_id = d.telegram_id
     ${whereClause}
     ORDER BY
       CASE WHEN d.status = 'PENDING' THEN 0 ELSE 1 END ASC,
       d.created_at DESC,
       d.id DESC
     LIMIT 200`,
    params
  );

  return result.rows.map((row) => mapDepositRequest(row, { includePlayer: true }));
}

async function getAdminDepositRequestById(id) {
  const result = await pool.query(
    `SELECT d.id, d.telegram_id, d.payment_account_id, d.bank_code, d.bank_name, d.method_type,
            d.account_label, d.account_value, d.amount, d.payment_reference,
            d.screenshot_data, (d.screenshot_data IS NOT NULL) AS has_screenshot, d.screenshot_mime,
            d.status, d.rejection_reason, d.reviewed_by, d.reviewed_at, d.wallet_transaction_id, d.created_at,
            p.first_name, p.username, p.phone_number, p.balance
     FROM deposit_requests d
     JOIN players p ON p.telegram_id = d.telegram_id
     WHERE d.id = $1`,
    [id]
  );
  if (!result.rowCount) {
    const err = new Error('Deposit request not found.');
    err.code = 'DEPOSIT_NOT_FOUND';
    throw err;
  }
  return mapDepositRequest(result.rows[0], { includeScreenshot: true, includePlayer: true });
}

async function reviewDepositRequest({ id, action, adminTelegramId, rejectionReason = null, amount = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const depositResult = await client.query(
      `SELECT d.id, d.telegram_id, d.amount, d.status, d.payment_account_id,
              d.bank_code, d.bank_name, d.method_type, d.account_label, d.account_value,
              d.payment_reference, (d.screenshot_data IS NOT NULL) AS has_screenshot,
              d.screenshot_mime, d.created_at
       FROM deposit_requests d
       WHERE d.id = $1
       FOR UPDATE`,
      [id]
    );
    if (!depositResult.rowCount) {
      const err = new Error('Deposit request not found.');
      err.code = 'DEPOSIT_NOT_FOUND';
      throw err;
    }

    const deposit = depositResult.rows[0];
    if (deposit.status !== 'PENDING') {
      const err = new Error('This deposit request has already been reviewed.');
      err.code = 'DEPOSIT_ALREADY_REVIEWED';
      throw err;
    }

    let walletTransactionId = null;
    let newBalance = null;
    let approvedAmount = null;

    if (action === 'approve') {
      const existingAmount = deposit.amount === null || deposit.amount === undefined ? null : Number(deposit.amount);
      approvedAmount = existingAmount !== null ? existingAmount : amount;
      if (approvedAmount === null || approvedAmount === undefined || !Number.isFinite(approvedAmount) || approvedAmount <= 0) {
        const err = new Error('Enter the verified deposit amount before approving.');
        err.code = 'DEPOSIT_AMOUNT_REQUIRED';
        throw err;
      }

      const playerResult = await client.query(
        'SELECT balance, is_banned FROM players WHERE telegram_id = $1 FOR UPDATE',
        [deposit.telegram_id]
      );
      if (!playerResult.rowCount) {
        const err = new Error('Player account not found.');
        err.code = 'PLAYER_NOT_FOUND';
        throw err;
      }
      if (playerResult.rows[0].is_banned) {
        const err = new Error('Cannot approve deposit for a banned player.');
        err.code = 'PLAYER_BANNED';
        throw err;
      }

      const idempotencyKey = `deposit-request:${deposit.id}`;
      const txInsert = await client.query(
        `INSERT INTO wallet_transactions
           (idempotency_key, telegram_id, type, amount, source, admin_telegram_id)
         VALUES ($1, $2, 'DEPOSIT', $3, 'PAYMENT', $4)
         RETURNING id`,
        [idempotencyKey, deposit.telegram_id, approvedAmount, adminTelegramId]
      );
      walletTransactionId = txInsert.rows[0].id;

      const updatedPlayer = await client.query(
        'UPDATE players SET balance = balance + $1 WHERE telegram_id = $2 RETURNING balance',
        [approvedAmount, deposit.telegram_id]
      );
      newBalance = Number(updatedPlayer.rows[0].balance);
    }

    const nextStatus = action === 'approve' ? 'APPROVED' : 'REJECTED';
    const updatedDeposit = await client.query(
      `UPDATE deposit_requests
       SET status = $1,
           amount = COALESCE(amount, $2),
           rejection_reason = $3,
           reviewed_by = $4,
           reviewed_at = CURRENT_TIMESTAMP,
           wallet_transaction_id = $5
       WHERE id = $6
       RETURNING id, telegram_id, payment_account_id, bank_code, bank_name, method_type,
                 account_label, account_value, amount, payment_reference,
                 screenshot_data, (screenshot_data IS NOT NULL) AS has_screenshot, screenshot_mime,
                 status, rejection_reason, reviewed_by, reviewed_at, wallet_transaction_id, created_at`,
      [
        nextStatus,
        action === 'approve' ? approvedAmount : null,
        action === 'reject' ? rejectionReason : null,
        adminTelegramId,
        walletTransactionId,
        deposit.id,
      ]
    );

    const playerRow = await client.query(
      'SELECT first_name, username, phone_number, balance FROM players WHERE telegram_id = $1',
      [deposit.telegram_id]
    );
    const mergedRow = { ...updatedDeposit.rows[0], ...(playerRow.rows[0] || {}) };

    await client.query('COMMIT');
    return {
      deposit: mapDepositRequest(mergedRow, { includeScreenshot: true, includePlayer: true }),
      newBalance: newBalance ?? Number(playerRow.rows[0]?.balance ?? 0),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  listPaymentAccounts,
  getPaymentAccountById,
  createPaymentAccount,
  updatePaymentAccount,
  deletePaymentAccount,
  createDepositRequest,
  listPlayerDepositRequests,
  getPlayerDepositRequestById,
  listAdminDepositRequests,
  getAdminDepositRequestById,
  reviewDepositRequest,
};
