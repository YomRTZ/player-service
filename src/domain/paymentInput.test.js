const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validatePaymentAccountInput,
  validateDepositRequestInput,
  normalizeBankCode,
  parseDepositAmount,
} = require('./paymentInput');

const VALID_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_UUID = '11111111-2222-4333-8444-555555555555';

test('normalizes bank codes including CBE/Dashen aliases', () => {
  assert.equal(normalizeBankCode('cbe'), 'CBE');
  assert.equal(normalizeBankCode('CPE'), 'CBE');
  assert.equal(normalizeBankCode('dashen'), 'DASHEN');
  assert.equal(normalizeBankCode('dashin'), 'DASHEN');
  assert.equal(normalizeBankCode('other'), null);
});

test('validates phone and bank account entries', () => {
  const phone = validatePaymentAccountInput({
    bankCode: 'CBE',
    methodType: 'PHONE',
    accountLabel: 'Sure Bingo Main',
    accountValue: '0911223344',
  });
  assert.equal(phone.ok, true);
  assert.equal(phone.data.accountValue, '+251911223344');

  const account = validatePaymentAccountInput({
    bankCode: 'DASHEN',
    methodType: 'ACCOUNT',
    accountLabel: 'Sure Bingo Dashen',
    accountValue: '5012-3456-78901',
  });
  assert.equal(account.ok, true);
  assert.equal(account.data.accountValue, '5012345678901');

  const invalid = validatePaymentAccountInput({
    bankCode: 'DASHEN',
    methodType: 'ACCOUNT',
    accountLabel: 'Bad',
    accountValue: '123',
  });
  assert.equal(invalid.ok, false);
});

test('validates deposit amount bounds', () => {
  assert.equal(parseDepositAmount('250'), 250);
  assert.equal(parseDepositAmount('100.50'), 100.5);
  assert.equal(parseDepositAmount(0), null);
  assert.equal(parseDepositAmount('100001'), null);
  assert.equal(parseDepositAmount('10.123'), null);
});

test('allows omitting deposit amount and still rejects invalid amounts', () => {
  const withoutAmount = validateDepositRequestInput({
    paymentAccountId: 1,
    paymentReference: 'FT240101ABC',
    requestId: VALID_UUID,
  });
  assert.equal(withoutAmount.ok, true);
  assert.equal(withoutAmount.data.amount, null);

  const withoutAmountScreenshot = validateDepositRequestInput({
    paymentAccountId: 2,
    screenshotData: VALID_PNG_BASE64,
    requestId: VALID_UUID,
  });
  assert.equal(withoutAmountScreenshot.ok, true);
  assert.equal(withoutAmountScreenshot.data.amount, null);

  const invalidAmount = validateDepositRequestInput({
    paymentAccountId: 1,
    amount: 0,
    paymentReference: 'FT240101ABC',
    requestId: VALID_UUID,
  });
  assert.equal(invalidAmount.ok, false);
});

test('requires payment account and at least screenshot or payment number', () => {
  const missingProof = validateDepositRequestInput({
    paymentAccountId: 1,
    amount: 500,
    requestId: VALID_UUID,
  });
  assert.equal(missingProof.ok, false);

  const missingAccount = validateDepositRequestInput({
    amount: 500,
    paymentReference: 'FT240101ABC',
    requestId: VALID_UUID,
  });
  assert.equal(missingAccount.ok, false);

  const withRef = validateDepositRequestInput({
    paymentAccountId: 1,
    amount: 500,
    paymentReference: 'FT240101ABC',
    requestId: VALID_UUID,
  });
  assert.equal(withRef.ok, true);
  assert.equal(withRef.data.paymentReference, 'FT240101ABC');

  const withScreenshot = validateDepositRequestInput({
    paymentAccountId: 2,
    amount: 1000,
    screenshotData: VALID_PNG_BASE64,
    requestId: VALID_UUID,
  });
  assert.equal(withScreenshot.ok, true);
  assert.equal(withScreenshot.data.screenshotMime, 'image/png');
});

test('rejects spoofed screenshot bytes', () => {
  const fakePng = `data:image/png;base64,${Buffer.from('not really a png image').toString('base64')}`;
  const result = validateDepositRequestInput({
    paymentAccountId: 1,
    amount: 200,
    screenshotData: fakePng,
    requestId: VALID_UUID,
  });
  assert.equal(result.ok, false);
});

test('accepts the static CBE and Dashen account and phone values only', () => {
  const cbeAccount = validateDepositRequestInput({
    bankCode: 'CBE',
    methodType: 'ACCOUNT',
    accountValue: '0000000000000',
    amount: 100,
    paymentReference: 'FT12345',
    requestId: VALID_UUID,
  });
  assert.equal(cbeAccount.ok, true);
  assert.equal(cbeAccount.data.staticAccount.accountValue, '0000000000000');

  const dashenPhone = validateDepositRequestInput({
    bankCode: 'DASHEN',
    methodType: 'PHONE',
    accountValue: '+251 9XX XXX XXX',
    amount: 50,
    screenshotData: VALID_PNG_BASE64,
    requestId: VALID_UUID,
  });
  assert.equal(dashenPhone.ok, true);
  assert.equal(dashenPhone.data.staticAccount.accountValue, '+251 9XX XXX XXX');

  const spoofed = validateDepositRequestInput({
    bankCode: 'CBE',
    methodType: 'ACCOUNT',
    accountValue: '9999999999999',
    amount: 100,
    paymentReference: 'FT12345',
    requestId: VALID_UUID,
  });
  assert.equal(spoofed.ok, false);
});
