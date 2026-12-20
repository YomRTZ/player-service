'use strict';

// internalRoutes.js — internal HTTP glue for the player-service; logic lives in use-cases.

const express = require('express');
const requireInternalKey = require('../middleware/requireInternalKey');
const {
  resolvePlayerFromInitData,
  getBalance,
  registerContact,
  processTestDeposit,
  processAdminTestCredit,
  processStakeDebit,
  processStakeRefund,
  processCreditWinners,
  listVerifiedPlayers,
} = require('../use-cases/playerUseCases');
const {
  listAllPaymentAccountsForAdmin,
  createPaymentAccountForAdmin,
  updatePaymentAccountForAdmin,
  deletePaymentAccountForAdmin,
  listDepositRequestsForAdmin,
  getDepositRequestForAdmin,
  reviewDepositRequestForAdmin,
} = require('../use-cases/paymentUseCases');

const router = express.Router();
router.use(requireInternalKey);

// Resolve a Telegram identity from initData (used by room/game/bot services).
router.post('/players/resolve', async (req, res, next) => {
  try {
    res.json(await resolvePlayerFromInitData(req.body.initData));
  } catch (error) {
    next(error);
  }
});

// Return a player's wallet balance and verification flags.
router.post('/players/balance', async (req, res, next) => {
  try {
    const telegramId = String(req.body?.telegramId || '');
    if (!/^\d{1,20}$/.test(telegramId)) {
      return res.status(400).json({ error: 'Invalid Telegram account.' });
    }
    res.json(await getBalance(telegramId));
  } catch (error) {
    next(error);
  }
});

// Register a player's phone number (called by the Telegram bot).
router.post('/players/register-contact', async (req, res, next) => {
  try {
    const { telegramId, username, firstName, phoneNumber } = req.body || {};
    const safeTelegramId = String(telegramId || '');
    const rawFirstName = typeof firstName === 'string' ? firstName.trim() : '';

    if (!/^\d{1,20}$/.test(safeTelegramId) ||
        (rawFirstName && rawFirstName.length > 100) ||
        (username !== null && username !== undefined &&
          (typeof username !== 'string' || username.length > 100))) {
      return res.status(400).json({ error: 'A valid Telegram identity is required.' });
    }

    res.status(201).json(await registerContact({
      telegramId: safeTelegramId,
      username: username || null,
      firstName: rawFirstName || 'Player',
      phoneNumber,
    }));
  } catch (error) {
    next(error);
  }
});

// Bot-initiated test deposit.
router.post('/wallet/test-deposits', async (req, res, next) => {
  try {
    const { telegramId, amount, idempotencyKey } = req.body || {};
    res.json(await processTestDeposit({
      telegramId: String(telegramId || ''),
      amount,
      idempotencyKey,
    }));
  } catch (error) {
    next(error);
  }
});

// List verified players for the admin UI.
router.get('/admin/players', async (_req, res, next) => {
  try {
    res.json({ players: await listVerifiedPlayers() });
  } catch (error) {
    next(error);
  }
});

// Admin-initiated test credit.
router.post('/admin/wallet/test-deposits', async (req, res, next) => {
  try {
    const { telegramId, amount, adminTelegramId, idempotencyKey } = req.body || {};
    res.json(await processAdminTestCredit({ telegramId, amount, adminTelegramId, idempotencyKey }));
  } catch (error) {
    next(error);
  }
});

// Debit a room stake.
router.post('/wallet/stakes/debit', async (req, res, next) => {
  try {
    const { telegramId, amount, idempotencyKey } = req.body;
    res.json(await processStakeDebit({ telegramId, amount, idempotencyKey }));
  } catch (error) {
    next(error);
  }
});

// Refund an unselected-room stake.
router.post('/wallet/stakes/refund', async (req, res, next) => {
  try {
    const { telegramId, amount, originalIdempotencyKey, idempotencyKey } = req.body || {};
    res.json(await processStakeRefund({ telegramId, amount, originalIdempotencyKey, idempotencyKey }));
  } catch (error) {
    next(error);
  }
});

// Credit match winners.
router.post('/wallet/wins', async (req, res, next) => {
  try {
    res.json(await processCreditWinners(req.body || {}));
  } catch (error) {
    next(error);
  }
});

// Admin payment accounts management (CBE & Dashen Bank phone/account numbers).
router.get('/admin/payment-accounts', async (_req, res, next) => {
  try {
    res.json(await listAllPaymentAccountsForAdmin());
  } catch (error) {
    next(error);
  }
});

router.post('/admin/payment-accounts', async (req, res, next) => {
  try {
    const { adminTelegramId, ...payload } = req.body || {};
    res.status(201).json(await createPaymentAccountForAdmin(payload, adminTelegramId));
  } catch (error) {
    next(error);
  }
});

router.patch('/admin/payment-accounts/:id', async (req, res, next) => {
  try {
    res.json(await updatePaymentAccountForAdmin(req.params.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/payment-accounts/:id', async (req, res, next) => {
  try {
    res.json(await deletePaymentAccountForAdmin(req.params.id));
  } catch (error) {
    next(error);
  }
});

// Admin deposit request queue & review.
router.get('/admin/deposits', async (req, res, next) => {
  try {
    res.json(await listDepositRequestsForAdmin({
      status: req.query.status,
      q: req.query.q,
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/admin/deposits/:id', async (req, res, next) => {
  try {
    res.json(await getDepositRequestForAdmin(req.params.id));
  } catch (error) {
    next(error);
  }
});

router.post('/admin/deposits/:id/review', async (req, res, next) => {
  try {
    res.json(await reviewDepositRequestForAdmin(req.params.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
