const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { verifyTelegramInitData } = require('./telegramAuth');

const botToken = 'test-bot-token';

function signedInitData(user, authDate) {
  const values = new Map([
    ['auth_date', String(authDate)],
    ['user', JSON.stringify(user)],
  ]);
  const dataCheckString = [...values.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  values.set('hash', hash);
  return new URLSearchParams(values).toString();
}

test('verifies Telegram initData and extracts a safe player identity', () => {
  const now = 1_800_000_000;
  const initData = signedInitData(
    { id: 987654321, username: 'bingo_player', first_name: 'Bingo' },
    now
  );

  assert.deepEqual(verifyTelegramInitData(initData, botToken, now), {
    telegramId: '987654321',
    username: 'bingo_player',
    firstName: 'Bingo',
  });
});

test('verifies Telegram initData against a fixed HMAC test vector', () => {
  const initData = 'auth_date=1800000000&user=%7B%22id%22%3A987654321%2C%22username%22%3A%22bingo_player%22%2C%22first_name%22%3A%22Bingo%22%7D&hash=f101c804d68a5ac78e9f48b6b8ffdbfd369d3d916d3aa877f80ab112beafcbff';

  assert.deepEqual(verifyTelegramInitData(initData, botToken, 1_800_000_000), {
    telegramId: '987654321',
    username: 'bingo_player',
    firstName: 'Bingo',
  });
});

test('includes Telegram signature in the bot-token HMAC check string', () => {
  const initData = 'auth_date=1800000000&signature=abc123_-&user=%7B%22id%22%3A987654321%2C%22username%22%3A%22bingo_player%22%2C%22first_name%22%3A%22Bingo%22%7D&hash=d036840e8f8cf807d73529d84ce5b0019dc232e84970a5aadbf4ae52c6a86a52';

  assert.deepEqual(verifyTelegramInitData(initData, botToken, 1_800_000_000), {
    telegramId: '987654321',
    username: 'bingo_player',
    firstName: 'Bingo',
  });
});

test('rejects tampered and expired Telegram initData', () => {
  const now = 1_800_000_000;
  const signed = signedInitData({ id: 987654321 }, now);
  const tampered = new URLSearchParams(signed);
  tampered.set('user', JSON.stringify({ id: 1 }));

  assert.throws(
    () => verifyTelegramInitData(tampered.toString(), botToken, now),
    /signature is invalid/
  );
  assert.throws(
    () => verifyTelegramInitData(signedInitData({ id: 987654321 }, now - 86_401), botToken, now),
    /expired/
  );
});
