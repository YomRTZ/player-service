const MAX_TEST_DEPOSIT_AMOUNT = 10000;

function normalizePhoneNumber(value) {
  if (typeof value !== 'string') return null;
  const phoneNumber = value.replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(phoneNumber) ? phoneNumber : null;
}

function parseTestDepositAmount(value) {
  const amountString = typeof value === 'number' ? String(value) : value;
  if (typeof amountString !== 'string' || !/^\d{1,5}$/.test(amountString)) return null;
  const amount = Number(amountString);
  return amount >= 1 && amount <= MAX_TEST_DEPOSIT_AMOUNT ? amount : null;
}

function testDepositsEnabled(env = process.env) {
  return env.NODE_ENV === 'development' && env.ENABLE_TEST_DEPOSITS === 'true';
}

function adminTestCreditsEnabled(env = process.env) {
  return env.ENABLE_ADMIN_TEST_CREDITS !== 'false';
}

module.exports = {
  MAX_TEST_DEPOSIT_AMOUNT,
  normalizePhoneNumber,
  parseTestDepositAmount,
  testDepositsEnabled,
  adminTestCreditsEnabled,
};
