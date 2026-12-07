const express = require('express');
const { verifyTelegramInitData } = require('../config/telegramAuth');
const { upsertPlayer, getRecentTransactions } = require('../repositories/playerRepository');

const router = express.Router();

router.get('/me', async (req, res, next) => {
  try {
    const identity = verifyTelegramInitData(
      req.get('X-Telegram-Init-Data'),
      process.env.TELEGRAM_BOT_TOKEN
    );
    const player = await upsertPlayer(identity);
    if (player.is_banned) return res.status(403).json({ error: 'This account cannot play.' });
    const transactions = await getRecentTransactions(player.telegram_id);

    res.json({
      telegramId: player.telegram_id,
      username: player.username,
      firstName: player.first_name,
      balance: Number(player.balance),
      phoneNumber: player.phone_number,
      phoneVerified: Boolean(player.phone_verified_at),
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

module.exports = router;
