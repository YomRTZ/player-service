const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizePhoneNumber,
  parseTestDepositAmount,
  testDepositsEnabled,
  adminTestCreditsEnabled,
} = require('./playerInput');

test('normalizes and validates a Telegram-shared international phone number', () => {
  assert.equal(normalizePhoneNumber('+251 91-234-5678'), '+251912345678');
  assert.equal(normalizePhoneNumber('0912345678'), '+251912345678');
  assert.equal(normalizePhoneNumber('251 91-234-5678'), '+251912345678');
  assert.equal(normalizePhoneNumber('0712345678'), '+251712345678');
  assert.equal(normalizePhoneNumber('1234567890'), null);
});

test('accepts only whole test deposits within the allowed amount', () => {
  assert.equal(parseTestDepositAmount('1000'), 1000);
  assert.equal(parseTestDepositAmount('0'), null);
  assert.equal(parseTestDepositAmount('10000.50'), null);
  assert.equal(parseTestDepositAmount('10001'), null);
});

test('enables test deposits when ENABLE_TEST_DEPOSITS is true, regardless of NODE_ENV', () => {
  assert.equal(testDepositsEnabled({ ENABLE_TEST_DEPOSITS: 'true' }), true);
  assert.equal(testDepositsEnabled({ NODE_ENV: 'production', ENABLE_TEST_DEPOSITS: 'true' }), true);
  assert.equal(testDepositsEnabled({ NODE_ENV: 'development', ENABLE_TEST_DEPOSITS: 'true' }), true);
  assert.equal(testDepositsEnabled({ ENABLE_TEST_DEPOSITS: 'false' }), false);
  assert.equal(testDepositsEnabled({}), false);
});

test('enables admin-only demo credits by default and supports explicitly disabling them', () => {
  assert.equal(adminTestCreditsEnabled({ NODE_ENV: 'production' }), true);
  assert.equal(adminTestCreditsEnabled({ NODE_ENV: 'production', ENABLE_ADMIN_TEST_CREDITS: 'true' }), true);
  assert.equal(adminTestCreditsEnabled({ NODE_ENV: 'production', ENABLE_ADMIN_TEST_CREDITS: 'false' }), false);
});
