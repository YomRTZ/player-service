const express = require('express');
const { verifyTelegramInitData } = require('../config/telegramAuth');
const { upsertPlayer, getRecentTransactions, registerPlayerWithPhone, getPlayerStats } = require('../repositories/playerRepository');
const { normalizePhoneNumber } = require('../domain/playerInput');

const router = express.Router();

router.get('/me', async (req, res, next) => {
  try {
    const identity = verifyTelegramInitData(
      req.get('X-Telegram-Init-Data'),
      process.env.TELEGRAM_BOT_TOKEN
    );
    const player = await upsertPlayer(identity);
    if (player.is_banned) return res.status(403).json({ error: 'This account cannot play.' });
    const [transactions, stats] = await Promise.all([
      getRecentTransactions(player.telegram_id),
      getPlayerStats(player.telegram_id),
    ]);

    res.json({
      telegramId: player.telegram_id,
      username: player.username,
      firstName: player.first_name,
      balance: Number(player.balance),
      phoneNumber: player.phone_number,
      phoneVerified: Boolean(player.phone_verified_at),
      gamesWon: stats.gamesWon,
      transactions: transactions.map((transaction) => ({
        type: transaction.type === 'DEPOSIT'
          ? (transaction.source === 'TEST' ? 'Test Deposit' : 'Deposit')
          : transaction.type === 'STAKE_DEDUCT'
            ? 'Game Stake'
            : transaction.type === 'WIN_CREDIT'
              ? 'Game Win'
              : 'Refund',
        ref: `TX${transaction.id}`,
        amount: Number(transaction.amount) * (transaction.type === 'STAKE_DEDUCT' ? -1 : 1),
        date: transaction.created_at,
        status: 'Completed',
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/register-contact', async (req, res, next) => {
  try {
    const identity = verifyTelegramInitData(
      req.get('X-Telegram-Init-Data'),
      process.env.TELEGRAM_BOT_TOKEN
    );
    const { phoneNumber } = req.body || {};
    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    if (!normalizedPhone) {
      return res.status(400).json({
        error: 'The shared phone number is not in a supported format. Please share your Telegram contact again.',
      });
    }
    const player = await registerPlayerWithPhone({
      telegramId: identity.telegramId,
      username: identity.username || null,
      firstName: identity.firstName || 'Player',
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

module.exports = router;
