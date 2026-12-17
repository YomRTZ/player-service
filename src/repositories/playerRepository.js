const pool = require('../config/database');

async function upsertPlayer(user) {
  const result = await pool.query(
    `INSERT INTO players (telegram_id, username, first_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (telegram_id) DO UPDATE
       SET username = EXCLUDED.username,
           first_name = EXCLUDED.first_name
     RETURNING telegram_id, username, first_name, balance, is_banned,
               phone_number, phone_verified_at`,
    [user.telegramId, user.username, user.firstName]
  );
  return result.rows[0];
}

async function registerPlayerWithPhone(user, phoneNumber) {
  const result = await pool.query(
    `INSERT INTO players
       (telegram_id, username, first_name, phone_number, phone_verified_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
     ON CONFLICT (telegram_id) DO UPDATE
       SET username = EXCLUDED.username,
           first_name = EXCLUDED.first_name,
           phone_number = EXCLUDED.phone_number,
           phone_verified_at = CURRENT_TIMESTAMP
     RETURNING telegram_id, username, first_name, balance, is_banned,
               phone_number, phone_verified_at`,
    [user.telegramId, user.username, user.firstName, phoneNumber]
  );
  return result.rows[0];
}

async function getRecentTransactions(telegramId) {
  const result = await pool.query(
    `SELECT id, type, amount, source, created_at
     FROM wallet_transactions
     WHERE telegram_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 50`,
    [telegramId]
  );
  return result.rows;
}

async function getPlayerStats(telegramId) {
  const result = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE type = 'WIN_CREDIT')::int AS games_won
     FROM wallet_transactions
     WHERE telegram_id = $1`,
    [telegramId]
  );
  return {
    gamesWon: result.rows[0]?.games_won ?? 0,
  };
}

async function getPlayerWallet(telegramId) {
  const result = await pool.query(
    `SELECT balance, is_banned, phone_verified_at
     FROM players WHERE telegram_id = $1`,
    [telegramId]
  );
  if (!result.rowCount) {
    const error = new Error('Register with the bot before checking your balance.');
    error.code = 'PLAYER_NOT_FOUND';
    throw error;
  }
  if (result.rows[0].is_banned) {
    const error = new Error('This account cannot access its wallet.');
    error.code = 'PLAYER_BANNED';
    throw error;
  }
  return {
    balance: Number(result.rows[0].balance),
    phoneVerified: Boolean(result.rows[0].phone_verified_at),
  };
}

async function getVerifiedPlayersForAdmin() {
  const result = await pool.query(
    `SELECT telegram_id, username, first_name, phone_number, balance
     FROM players
     WHERE phone_verified_at IS NOT NULL
       AND phone_number IS NOT NULL
       AND is_banned = FALSE
     ORDER BY first_name, username, telegram_id`
  );
  return result.rows.map((player) => ({
    telegramId: player.telegram_id,
    username: player.username,
    firstName: player.first_name,
    phoneNumber: player.phone_number,
    balance: Number(player.balance),
  }));
}

async function creditTestDeposit({ telegramId, amount, idempotencyKey, adminTelegramId = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const playerResult = await client.query(
      `SELECT balance, is_banned, phone_verified_at
       FROM players WHERE telegram_id = $1 FOR UPDATE`,
      [telegramId]
    );
    if (!playerResult.rowCount) {
      const error = new Error('Register and verify your phone number with the bot first.');
      error.code = 'PLAYER_NOT_FOUND';
      throw error;
    }

    const player = playerResult.rows[0];
    if (player.is_banned) {
      const error = new Error('This account cannot receive wallet credits.');
      error.code = 'PLAYER_BANNED';
      throw error;
    }
    if (!player.phone_verified_at) {
      const error = new Error('Share your own Telegram phone contact with the bot before depositing.');
      error.code = 'PHONE_NOT_VERIFIED';
      throw error;
    }

    const existing = await client.query(
      `SELECT telegram_id, amount, type, source, admin_telegram_id
       FROM wallet_transactions WHERE idempotency_key = $1`,
      [idempotencyKey]
    );
    if (existing.rowCount) {
      const transaction = existing.rows[0];
      if (transaction.telegram_id !== telegramId ||
          Number(transaction.amount) !== amount ||
          transaction.type !== 'DEPOSIT' ||
          transaction.source !== 'TEST' ||
          transaction.admin_telegram_id !== adminTelegramId) {
        const error = new Error('This deposit request was already used for a different transaction.');
        error.code = 'IDEMPOTENCY_CONFLICT';
        throw error;
      }
      const current = await client.query(
        'SELECT balance FROM players WHERE telegram_id = $1',
        [telegramId]
      );
      await client.query('COMMIT');
      return { balance: Number(current.rows[0].balance), duplicate: true };
    }

    const updated = await client.query(
      `UPDATE players SET balance = balance + $1
       WHERE telegram_id = $2 RETURNING balance`,
      [amount, telegramId]
    );
    await client.query(
      `INSERT INTO wallet_transactions
         (idempotency_key, telegram_id, type, amount, source, admin_telegram_id)
       VALUES ($1, $2, 'DEPOSIT', $3, 'TEST', $4)`,
      [idempotencyKey, telegramId, amount, adminTelegramId]
    );
    await client.query('COMMIT');
    return { balance: Number(updated.rows[0].balance), duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function debitStake({ telegramId, amount, idempotencyKey }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const playerResult = await client.query(
      'SELECT balance, is_banned FROM players WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );
    if (!playerResult.rowCount) {
      const notFound = new Error('Player is not registered.');
      notFound.code = 'PLAYER_NOT_FOUND';
      throw notFound;
    }

    const existing = await client.query(
      `SELECT telegram_id, amount, type
       FROM wallet_transactions WHERE idempotency_key = $1`,
      [idempotencyKey]
    );

    if (existing.rowCount) {
      const transaction = existing.rows[0];
      if (transaction.telegram_id !== telegramId || Number(transaction.amount) !== amount || transaction.type !== 'STAKE_DEDUCT') {
        const conflict = new Error('Idempotency key was already used for a different transaction.');
        conflict.code = 'IDEMPOTENCY_CONFLICT';
        throw conflict;
      }
      const current = await client.query('SELECT balance FROM players WHERE telegram_id = $1', [telegramId]);
      await client.query('COMMIT');
      return { balance: Number(current.rows[0].balance), duplicate: true };
    }

    const player = playerResult.rows[0];
    if (player.is_banned) {
      const banned = new Error('This player cannot join games.');
      banned.code = 'PLAYER_BANNED';
      throw banned;
    }
    if (Number(player.balance) < amount) {
      const insufficient = new Error('Insufficient Birr balance.');
      insufficient.code = 'INSUFFICIENT_BALANCE';
      insufficient.balance = Number(player.balance);
      throw insufficient;
    }

    const updated = await client.query(
      'UPDATE players SET balance = balance - $1 WHERE telegram_id = $2 RETURNING balance',
      [amount, telegramId]
    );
    await client.query(
      `INSERT INTO wallet_transactions (idempotency_key, telegram_id, type, amount)
       VALUES ($1, $2, 'STAKE_DEDUCT', $3)`,
      [idempotencyKey, telegramId, amount]
    );
    await client.query('COMMIT');
    return { balance: Number(updated.rows[0].balance), duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function refundStake({ telegramId, amount, originalIdempotencyKey, idempotencyKey }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const playerResult = await client.query(
      'SELECT balance FROM players WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );
    if (!playerResult.rowCount) {
      const error = new Error('Player is not registered.');
      error.code = 'PLAYER_NOT_FOUND';
      throw error;
    }

    const original = await client.query(
      `SELECT telegram_id, amount, type
       FROM wallet_transactions WHERE idempotency_key = $1`,
      [originalIdempotencyKey]
    );
    if (!original.rowCount) {
      await client.query('COMMIT');
      return { balance: Number(playerResult.rows[0].balance), duplicate: false, refunded: false };
    }
    if (original.rows[0].telegram_id !== telegramId ||
        Number(original.rows[0].amount) !== amount ||
        original.rows[0].type !== 'STAKE_DEDUCT') {
      const error = new Error('The original stake transaction could not be verified.');
      error.code = 'STAKE_NOT_FOUND';
      throw error;
    }

    const existing = await client.query(
      `SELECT telegram_id, amount, type
       FROM wallet_transactions WHERE idempotency_key = $1`,
      [idempotencyKey]
    );
    if (existing.rowCount) {
      const transaction = existing.rows[0];
      if (transaction.telegram_id !== telegramId ||
          Number(transaction.amount) !== amount ||
          transaction.type !== 'REFUND') {
        const error = new Error('This refund request was already used for a different transaction.');
        error.code = 'IDEMPOTENCY_CONFLICT';
        throw error;
      }
      const current = await client.query(
        'SELECT balance FROM players WHERE telegram_id = $1',
        [telegramId]
      );
      await client.query('COMMIT');
      return { balance: Number(current.rows[0].balance), duplicate: true, refunded: true };
    }

    const updated = await client.query(
      'UPDATE players SET balance = balance + $1 WHERE telegram_id = $2 RETURNING balance',
      [amount, telegramId]
    );
    await client.query(
      `INSERT INTO wallet_transactions (idempotency_key, telegram_id, type, amount)
       VALUES ($1, $2, 'REFUND', $3)`,
      [idempotencyKey, telegramId, amount]
    );
    await client.query('COMMIT');
    return { balance: Number(updated.rows[0].balance), duplicate: false, refunded: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * creditWinners
 *
 * Credits prize money to one or more winners in a single transaction.
 * Each winner entry must carry a unique idempotency key so a retry
 * after a crash never double-pays.
 *
 * @param {Array<{telegramId, amount, idempotencyKey}>} winners
 * @returns {Array<{telegramId, balance, duplicate}>}
 */
async function creditWinners(winners) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const results = [];

    for (const winner of winners) {
      const { telegramId, amount, idempotencyKey } = winner;

      // Idempotency check — safe to retry if the process crashed mid-loop.
      const existing = await client.query(
        `SELECT telegram_id, amount, type
         FROM wallet_transactions WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      if (existing.rowCount) {
        const tx = existing.rows[0];
        if (tx.telegram_id !== telegramId ||
            Number(tx.amount) !== amount ||
            tx.type !== 'WIN_CREDIT') {
          const error = new Error('Idempotency key was already used for a different win transaction.');
          error.code = 'IDEMPOTENCY_CONFLICT';
          throw error;
        }
        const current = await client.query(
          'SELECT balance FROM players WHERE telegram_id = $1',
          [telegramId]
        );
        results.push({ telegramId, balance: Number(current.rows[0].balance), duplicate: true });
        continue;
      }

      const updated = await client.query(
        'UPDATE players SET balance = balance + $1 WHERE telegram_id = $2 RETURNING balance',
        [amount, telegramId]
      );
      if (!updated.rowCount) {
        const error = new Error(`Winner ${telegramId} not found.`);
        error.code = 'PLAYER_NOT_FOUND';
        throw error;
      }
      await client.query(
        `INSERT INTO wallet_transactions (idempotency_key, telegram_id, type, amount)
         VALUES ($1, $2, 'WIN_CREDIT', $3)`,
        [idempotencyKey, telegramId, amount]
      );
      results.push({ telegramId, balance: Number(updated.rows[0].balance), duplicate: false });
    }

    await client.query('COMMIT');
    return results;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  upsertPlayer,
  registerPlayerWithPhone,
  getRecentTransactions,
  getPlayerStats,
  getPlayerWallet,
  getVerifiedPlayersForAdmin,
  creditTestDeposit,
  debitStake,
  refundStake,
  creditWinners,
};
