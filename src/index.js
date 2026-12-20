const express = require('express');
const pinoHttp = require('pino-http');
const playerRoutes = require('./routes/playerRoutes');
const internalRoutes = require('./routes/internalRoutes');
const runMigrations = require('./config/runMigrations');
const pool = require('./config/database');

const logger = pinoHttp({
  name: 'player-service',
  level: process.env.LOG_LEVEL || 'info',
  // Skip health-check noise in logs
  autoLogging: { ignore: (req) => req.url === '/health' },
});

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.disable('x-powered-by');
app.use(logger);
app.use(express.json({ limit: '4mb' }));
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
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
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
    PAYMENT_ACCOUNT_NOT_FOUND: 404,
    PAYMENT_ACCOUNT_INACTIVE: 400,
    DUPLICATE_PAYMENT_ACCOUNT: 409,
    DEPOSIT_NOT_FOUND: 404,
    DEPOSIT_ALREADY_REVIEWED: 409,
    DEPOSIT_AMOUNT_REQUIRED: 400,
  };
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Uploaded image is too large. Please choose a smaller screenshot.' });
  }
  if (error.message && error.message.startsWith('Telegram authentication data')) {
    return res.status(401).json({ error: error.message });
  }
  const status = statusByCode[error.code] || error.status || 500;
  if (status === 500) console.error('[player-service] Request error:', error);
  res.status(status).json({
    error: status === 500 ? 'Internal player-service error.' : error.message,
    ...(error.balance === undefined ? {} : { balance: error.balance }),
  });
});

let httpServer;

async function start() {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    throw new Error('TELEGRAM_BOT_TOKEN is required to verify Telegram Mini App users.');
  }
  if (!process.env.INTERNAL_API_KEY) {
    throw new Error('INTERNAL_API_KEY is required for internal service requests.');
  }

  await runMigrations();
  httpServer = app.listen(PORT, () => {
    console.log(`player-service running on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error('[player-service] Startup error:', error);
  process.exit(1);
});

function shutdown(signal) {
  console.log(`[player-service] ${signal} received — shutting down gracefully`);
  httpServer.close(() => {
    pool.end()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error('[player-service] Error during shutdown:', err);
        process.exit(1);
      });
  });
  // Force-exit after 10 s if connections don't drain
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT',  () => shutdown('SIGINT'));
