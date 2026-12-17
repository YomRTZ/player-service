const express = require('express');
const requireInternalKey = require('../middleware/requireInternalKey');
const { verifyTelegramInitData } = require('../config/telegramAuth');
const {
  upsertPlayer,
  registerPlayerWithPhone,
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

const router = express.Router();
router.use(requireInternalKey);

router.post('/players/resolve', async (req, res, next) => {
  try {
    const identity = verifyTelegramInitData(req.body.initData, process.env.TELEGRAM_BOT_TOKEN);
    const player = await upsertPlayer(identity);
    if (player.is_banned) return res.status(403).json({ error: 'This account cannot play.' });
    res.json({
      telegramId: player.telegram_id,
      username: player.username,
      firstName: player.first_name,
      balance: Number(player.balance),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/players/balance', async (req, res, next) => {
  try {
    const telegramId = String(req.body?.telegramId || '');
    if (!/^\d{1,20}$/.test(telegramId)) {
      return res.status(400).json({ error: 'Invalid Telegram account.' });
    }
    res.json(await getPlayerWallet(telegramId));
  } catch (error) {
    next(error);
  }
});

router.post('/players/register-contact', async (req, res, next) => {
  try {
    const { telegramId, username, firstName, phoneNumber } = req.body || {};
    const safeTelegramId = String(telegramId || '');
    const rawFirstName = typeof firstName === 'string' ? firstName.trim() : '';
    const safeFirstName = rawFirstName || 'Player';
    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    if (!/^\d{1,20}$/.test(safeTelegramId) || safeFirstName.length > 100 ||
        (username !== null && username !== undefined &&
          (typeof username !== 'string' || username.length > 100))) {
      return res.status(400).json({ error: 'A valid Telegram identity is required.' });
    }
    if (!normalizedPhone) {
      return res.status(400).json({
        error: 'The shared phone number is not in a supported format. Please share your Telegram contact again.',
      });
    }

    const player = await registerPlayerWithPhone({
      telegramId: safeTelegramId,
      username: username || null,
      firstName: safeFirstName,
    }, normalizedPhone);
    if (player.is_banned) return res.status(403).json({ error: 'This account cannot be registered.' });
    res.status(201).json({
      telegramId: player.telegram_id,
      phoneNumber: player.phone_number,
      phoneVerified: Boolean(player.phone_verified_at),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/wallet/test-deposits', async (req, res, next) => {
  try {
    if (!testDepositsEnabled()) {
      return res.status(404).json({ error: 'Test deposits are disabled.' });
    }

    const { telegramId, amount, idempotencyKey } = req.body || {};
    const safeTelegramId = String(telegramId || '');
    const keyMatch = typeof idempotencyKey === 'string'
      ? /^test-deposit:(\d+):(\d+)$/.exec(idempotencyKey)
      : null;
    if (!/^\d{1,20}$/.test(safeTelegramId) ||
        !Number.isInteger(amount) || amount < 1 || amount > MAX_TEST_DEPOSIT_AMOUNT ||
        !keyMatch || keyMatch[1] !== safeTelegramId) {
      return res.status(400).json({
        error: `Enter a whole-number test amount from 1 to ${MAX_TEST_DEPOSIT_AMOUNT} Birr.`,
      });
    }

    res.json({
      ...(await creditTestDeposit({
        telegramId: safeTelegramId,
        amount,
        idempotencyKey,
      })),
      testCredit: true,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/players', async (_req, res, next) => {
  try {
    res.json({ players: await getVerifiedPlayersForAdmin() });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/wallet/test-deposits', async (req, res, next) => {
  try {
    if (!adminTestCreditsEnabled()) {
      return res.status(404).json({ error: 'Test deposits are disabled.' });
    }

    const { telegramId, amount, adminTelegramId, idempotencyKey } = req.body || {};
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
      return res.status(400).json({
        error: `Enter a whole-number test amount from 1 to ${MAX_TEST_DEPOSIT_AMOUNT} Birr and select a valid registered player.`,
      });
    }

    res.json({
      ...(await creditTestDeposit({
        telegramId: safeTelegramId,
        amount: safeAmount,
        idempotencyKey,
        adminTelegramId: safeAdminTelegramId,
      })),
      testCredit: true,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/wallet/stakes/debit', async (req, res, next) => {
  try {
    const { telegramId, amount, idempotencyKey } = req.body;
    const playerId = String(telegramId);
    const keyMatch = typeof idempotencyKey === 'string'
      ? /^stake:(\d+):(\d+)$/.exec(idempotencyKey)
      : null;
    if (!/^\d+$/.test(playerId) || ![10, 20, 50, 100].includes(amount) ||
        !keyMatch || keyMatch[2] !== playerId) {
      return res.status(400).json({ error: 'Invalid stake debit request.' });
    }
    res.json(await debitStake({ telegramId: playerId, amount, idempotencyKey }));
  } catch (error) {
    next(error);
  }
});

router.post('/wallet/stakes/refund', async (req, res, next) => {
  try {
    const { telegramId, amount, originalIdempotencyKey, idempotencyKey } = req.body || {};
    const playerId = String(telegramId || '');
    const originalKeyMatch = typeof originalIdempotencyKey === 'string'
      ? /^stake:(\d+):(\d+)$/.exec(originalIdempotencyKey)
      : null;
    const refundKeyMatch = typeof idempotencyKey === 'string'
      ? /^refund:unselected:(\d+):(\d+)$/.exec(idempotencyKey)
      : null;
    if (!/^\d{1,20}$/.test(playerId) || !Number.isInteger(amount) ||
        ![10, 20, 50, 100].includes(amount) ||
        !originalKeyMatch || originalKeyMatch[2] !== playerId ||
        !refundKeyMatch || refundKeyMatch[2] !== playerId ||
        originalKeyMatch[1] !== refundKeyMatch[1]) {
      return res.status(400).json({ error: 'Invalid room stake refund request.' });
    }
    res.json(await refundStake({
      telegramId: playerId,
      amount,
      originalIdempotencyKey,
      idempotencyKey,
    }));
  } catch (error) {
    next(error);
  }
});

router.post('/wallet/wins', async (req, res, next) => {
  try {
    const { matchId, winners } = req.body || {};

    // Validate matchId is a positive integer.
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid match ID.' });
    }

    // winners must be a non-empty array of valid entries.
    if (!Array.isArray(winners) || winners.length === 0 || winners.length > 100) {
      return res.status(400).json({ error: 'winners must be a non-empty array.' });
    }

    for (const w of winners) {
      const playerId = String(w?.telegramId || '');
      // Amount must be a positive number (can be fractional after split).
      const amt = Number(w?.amount);
      const keyMatch = typeof w?.idempotencyKey === 'string'
        ? /^win:(\d+):(\d+)$/.exec(w.idempotencyKey)
        : null;
      if (
        !/^\d{1,20}$/.test(playerId) ||
        !Number.isFinite(amt) || amt <= 0 ||
        !keyMatch ||
        Number(keyMatch[1]) !== matchId
      ) {
        return res.status(400).json({ error: 'Invalid winner entry.' });
      }
    }

    const results = await creditWinners(
      winners.map((w) => ({
        telegramId: String(w.telegramId),
        amount: Number(w.amount),
        idempotencyKey: w.idempotencyKey,
      }))
    );
    res.json({ matchId, results });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
