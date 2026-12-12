const express = require('express');
const playerRoutes = require('./routes/playerRoutes');
const internalRoutes = require('./routes/internalRoutes');
const runMigrations = require('./config/runMigrations');

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
const allowedOrigins = [...new Set([
  ...(process.env.WEB_APP_ORIGIN || '').split(','),
  'http://localhost:5173',
].map((value) => {
  try {
    return new URL(value.trim()).origin;
  } catch {
    return '';
  }
}).filter(Boolean))];

app.use((req, res, next) => {
  const origin = req.get('Origin');

  if (origin && allowedOrigins.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Init-Data');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(origin && !allowedOrigins.includes(origin) ? 403 : 204);
  }
  next();
});

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api/players', playerRoutes);
app.use('/internal', internalRoutes);
app.use((error, _req, res, _next) => {
  const statusByCode = {
    INSUFFICIENT_BALANCE: 402,
    PLAYER_NOT_FOUND: 404,
    PLAYER_BANNED: 403,
    PHONE_NOT_VERIFIED: 403,
    IDEMPOTENCY_CONFLICT: 409,
    STAKE_NOT_FOUND: 409,
  };
  if (error.message.startsWith('Telegram authentication data')) {
    return res.status(401).json({ error: error.message });
  }
  const status = statusByCode[error.code] || 500;
  if (status === 500) console.error('[player-service] Request error:', error);
  res.status(status).json({
    error: status === 500 ? 'Internal player-service error.' : error.message,
    ...(error.balance === undefined ? {} : { balance: error.balance }),
  });
});

async function start() {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    throw new Error('TELEGRAM_BOT_TOKEN is required to verify Telegram Mini App users.');
  }
  if (!process.env.INTERNAL_API_KEY) {
    throw new Error('INTERNAL_API_KEY is required for internal service requests.');
  }

  await runMigrations();
  app.listen(PORT, () => {
    console.log(`player-service running on port ${PORT}`);
    setInterval(() => {
      fetch(`http://127.0.0.1:${PORT}/health`).catch(() => {});
    }, 4 * 60 * 1000);
  });
}

start().catch((error) => {
  console.error('[player-service] Startup error:', error);
  process.exit(1);
});
