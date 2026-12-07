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
  const secretKey = createHmac('sha256', botToken).update('WebAppData').digest();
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
