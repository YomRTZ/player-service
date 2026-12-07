const { createHmac, timingSafeEqual } = require('node:crypto');

const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60;

function verifyTelegramInitData(initData, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof initData !== 'string' || !initData || !botToken) {
    throw new Error('Telegram authentication data is required.');
  }

  const params = new URLSearchParams(initData);
  const values = new Map();
  for (const [key, value] of params) {
    if (values.has(key)) throw new Error('Telegram authentication data is malformed.');
    values.set(key, value);
  }

  const hash = values.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    throw new Error('Telegram authentication data is invalid.');
  }

  const authDate = Number(values.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate > nowSeconds + 60 || nowSeconds - authDate > MAX_AUTH_AGE_SECONDS) {
    throw new Error('Telegram authentication data has expired.');
  }

  const dataCheckString = [...values.entries()]
    .filter(([key]) => key !== 'hash' && key !== 'signature')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = createHmac('sha256', secretKey).update(dataCheckString).digest();
  const receivedHash = Buffer.from(hash, 'hex');

  if (receivedHash.length !== expectedHash.length || !timingSafeEqual(receivedHash, expectedHash)) {
    throw new Error('Telegram authentication data signature is invalid.');
  }

  let user;
  try {
    user = JSON.parse(values.get('user') || '');
  } catch {
    throw new Error('Telegram user data is malformed.');
  }
  if (!Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new Error('Telegram user data is invalid.');
  }

  return {
    telegramId: String(user.id),
    username: typeof user.username === 'string' ? user.username : null,
    firstName: typeof user.first_name === 'string' ? user.first_name : 'Player',
  };
}

module.exports = { verifyTelegramInitData };
