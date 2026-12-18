'use strict';

// playerUseCases.js — pure player-service business logic (no HTTP, no SQL, no fetch).

const { verifyTelegramInitData } = require('../config/telegramAuth');
const {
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
} = require('../repositories/playerRepository');
const {
  MAX_TEST_DEPOSIT_AMOUNT,
  normalizePhoneNumber,
  parseTestDepositAmount,
  testDepositsEnabled,
  adminTestCreditsEnabled,
} = require('../domain/playerInput');

// Identity

// Verify initData and upsert the player; returns a public player object.
async function resolvePlayerFromInitData(initData) {
  const identity = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  const player = await upsertPlayer(identity);
  if (player.is_banned) {
    const error = new Error('This account cannot play.');
    error.code = 'PLAYER_BANNED';
    error.status = 403;
    throw error;
  }
  return {
    telegramId: player.telegram_id,
    username: player.username,
    firstName: player.first_name,
    balance: Number(player.balance),
  };
}

// Profile

// Load the full player profile with recent transactions and stats.
async function getProfile(initData) {
  const identity = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  const player = await upsertPlayer(identity);
  if (player.is_banned) {
    const error = new Error('This account cannot play.');
    error.code = 'PLAYER_BANNED';
    error.status = 403;
    throw error;
  }

  const [transactions, stats] = await Promise.all([
    getRecentTransactions(player.telegram_id),
    getPlayerStats(player.telegram_id),
  ]);

  return {
    telegramId: player.telegram_id,
    username: player.username,
    firstName: player.first_name,
    balance: Number(player.balance),
    phoneNumber: player.phone_number,
    phoneVerified: Boolean(player.phone_verified_at),
    gamesWon: stats.gamesWon,
    transactions: transactions.map((tx) => ({
      type: tx.type === 'DEPOSIT'
        ? (tx.source === 'TEST' ? 'Test Deposit' : 'Deposit')
        : tx.type === 'STAKE_DEDUCT'
          ? 'Game Stake'
          : tx.type === 'WIN_CREDIT'
            ? 'Game Win'
            : 'Refund',
      ref: `TX${tx.id}`,
      amount: Number(tx.amount) * (tx.type === 'STAKE_DEDUCT' ? -1 : 1),
      date: tx.created_at,
      status: 'Completed',
    })),
  };
}

// Contact registration

// Register or update a player's phone number (Mini App and bot paths).
async function registerContact({ telegramId, username, firstName, phoneNumber }) {
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  if (!normalizedPhone) {
    const error = new Error(
      'The shared phone number is not in a supported format. Please share your Telegram contact again.'
    );
    error.status = 400;
    throw error;
  }

  const player = await registerPlayerWithPhone(
    { telegramId, username: username || null, firstName: firstName || 'Player' },
    normalizedPhone
  );

  if (player.is_banned) {
    const error = new Error('This account cannot be registered.');
    error.code = 'PLAYER_BANNED';
    error.status = 403;
    throw error;
  }

  return {
    telegramId: player.telegram_id,
    phoneNumber: player.phone_number,
    phoneVerified: Boolean(player.phone_verified_at),
  };
}

// Register contact from a raw Mini App initData string (public route).
async function registerContactFromInitData(initData, phoneNumber) {
  const identity = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  return registerContact({
    telegramId: identity.telegramId,
    username: identity.username || null,
    firstName: identity.firstName || 'Player',
    phoneNumber,
  });
}

// Wallet

async function getBalance(telegramId) {
  return getPlayerWallet(telegramId);
}

// Bot-initiated test deposit with idempotency-key checks.
async function processTestDeposit({ telegramId, amount, idempotencyKey }) {
  if (!testDepositsEnabled()) {
    const error = new Error('Test deposits are disabled.');
    error.status = 404;
    throw error;
  }

  const keyMatch = typeof idempotencyKey === 'string'
    ? /^test-deposit:(\d+):(\d+)$/.exec(idempotencyKey)
    : null;

  if (!/^\d{1,20}$/.test(String(telegramId)) ||
      !Number.isInteger(amount) || amount < 1 || amount > MAX_TEST_DEPOSIT_AMOUNT ||
      !keyMatch || keyMatch[1] !== String(telegramId)) {
    const error = new Error(`Enter a whole-number test amount from 1 to ${MAX_TEST_DEPOSIT_AMOUNT} Birr.`);
    error.status = 400;
    throw error;
  }

  const result = await creditTestDeposit({ telegramId: String(telegramId), amount, idempotencyKey });
  return { ...result, testCredit: true };
}

// Admin-initiated test credit with stricter key and amount validation.
async function processAdminTestCredit({ telegramId, amount, adminTelegramId, idempotencyKey }) {
  if (!adminTestCreditsEnabled()) {
    const error = new Error('Test deposits are disabled.');
    error.status = 404;
    throw error;
  }

  const safeTelegramId = String(telegramId || '');
  const safeAdminTelegramId = String(adminTelegramId || '');
  const safeAmount = parseTestDepositAmount(amount);
  const keyMatch = typeof idempotencyKey === 'string'
    ? /^admin-test-deposit:(\d{1,20}):([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(idempotencyKey)
    : null;

  if (!/^\d{1,20}$/.test(safeTelegramId) ||
      !/^\d{1,20}$/.test(safeAdminTelegramId) ||
      safeAmount === null ||
      !keyMatch ||
      keyMatch[1] !== safeAdminTelegramId) {
    const error = new Error(
      `Enter a whole-number test amount from 1 to ${MAX_TEST_DEPOSIT_AMOUNT} Birr and select a valid registered player.`
    );
    error.status = 400;
    throw error;
  }

  const result = await creditTestDeposit({
    telegramId: safeTelegramId,
    amount: safeAmount,
    idempotencyKey,
    adminTelegramId: safeAdminTelegramId,
  });
  return { ...result, testCredit: true };
}

// Debit a room stake; validates the stake:<session>:<player> key shape.
async function processStakeDebit({ telegramId, amount, idempotencyKey }) {
  const playerId = String(telegramId);
  const keyMatch = typeof idempotencyKey === 'string'
    ? /^stake:(\d+):(\d+)$/.exec(idempotencyKey)
    : null;

  if (!/^\d+$/.test(playerId) ||
      ![10, 20, 50, 100].includes(amount) ||
      !keyMatch || keyMatch[2] !== playerId) {
    const error = new Error('Invalid stake debit request.');
    error.status = 400;
    throw error;
  }

  return debitStake({ telegramId: playerId, amount, idempotencyKey });
}

// Refund an unselected-room stake against its original debit key.
async function processStakeRefund({ telegramId, amount, originalIdempotencyKey, idempotencyKey }) {
  const playerId = String(telegramId || '');
  const originalKeyMatch = typeof originalIdempotencyKey === 'string'
    ? /^stake:(\d+):(\d+)$/.exec(originalIdempotencyKey)
    : null;
  const refundKeyMatch = typeof idempotencyKey === 'string'
    ? /^refund:unselected:(\d+):(\d+)$/.exec(idempotencyKey)
    : null;

  if (!/^\d{1,20}$/.test(playerId) ||
      !Number.isInteger(amount) ||
      ![10, 20, 50, 100].includes(amount) ||
      !originalKeyMatch || originalKeyMatch[2] !== playerId ||
      !refundKeyMatch || refundKeyMatch[2] !== playerId ||
      originalKeyMatch[1] !== refundKeyMatch[1]) {
    const error = new Error('Invalid room stake refund request.');
    error.status = 400;
    throw error;
  }

  return refundStake({ telegramId: playerId, amount, originalIdempotencyKey, idempotencyKey });
}

// Credit match winners atomically; each entry carries a win:<match>:<player> key.
async function processCreditWinners({ matchId, winners }) {
  if (!Number.isInteger(matchId) || matchId <= 0) {
    const error = new Error('Invalid match ID.');
    error.status = 400;
    throw error;
  }
  if (!Array.isArray(winners) || winners.length === 0 || winners.length > 100) {
    const error = new Error('winners must be a non-empty array.');
    error.status = 400;
    throw error;
  }

  for (const w of winners) {
    const playerId = String(w?.telegramId || '');
    const amt = Number(w?.amount);
    const keyMatch = typeof w?.idempotencyKey === 'string'
      ? /^win:(\d+):(\d+)$/.exec(w.idempotencyKey)
      : null;

    if (!/^\d{1,20}$/.test(playerId) ||
        !Number.isFinite(amt) || amt <= 0 ||
        !keyMatch || Number(keyMatch[1]) !== matchId) {
      const error = new Error('Invalid winner entry.');
      error.status = 400;
      throw error;
    }
  }

  const results = await creditWinners(
    winners.map((w) => ({
      telegramId: String(w.telegramId),
      amount: Number(w.amount),
      idempotencyKey: w.idempotencyKey,
    }))
  );
  return { matchId, results };
}

// Admin

async function listVerifiedPlayers() {
  return getVerifiedPlayersForAdmin();
}

module.exports = {
  resolvePlayerFromInitData,
  getProfile,
  registerContact,
  registerContactFromInitData,
  getBalance,
  processTestDeposit,
  processAdminTestCredit,
  processStakeDebit,
  processStakeRefund,
  processCreditWinners,
  listVerifiedPlayers,
};
