'use strict';

const { normalizePhoneNumber } = require('./playerInput');

const BANKS = {
  CBE: { code: 'CBE', name: 'CBE (Commercial Bank of Ethiopia)', shortName: 'CBE' },
  DASHEN: { code: 'DASHEN', name: 'Dashen Bank', shortName: 'Dashen Bank' },
};

const STATIC_PAYMENT_ACCOUNTS = [
  {
    bankCode: 'CBE',
    bankName: BANKS.CBE.name,
    methodType: 'ACCOUNT',
    accountLabel: 'CBE Account',
    accountValue: '0000000000000',
  },
  {
    bankCode: 'CBE',
    bankName: BANKS.CBE.name,
    methodType: 'PHONE',
    accountLabel: 'CBE Phone',
    accountValue: '+251 9XX XXX XXX',
  },
  {
    bankCode: 'DASHEN',
    bankName: BANKS.DASHEN.name,
    methodType: 'ACCOUNT',
    accountLabel: 'Dashen Bank Account',
    accountValue: '0000000000000',
  },
  {
    bankCode: 'DASHEN',
    bankName: BANKS.DASHEN.name,
    methodType: 'PHONE',
    accountLabel: 'Dashen Bank Phone',
    accountValue: '+251 9XX XXX XXX',
  },
];

function findStaticPaymentAccount(bankCode, methodType, accountValue) {
  const normalizedBank = normalizeBankCode(bankCode);
  const normalizedMethod = normalizeMethodType(methodType);
  const trimmedValue = typeof accountValue === 'string' ? accountValue.trim() : '';
  if (!normalizedBank || !normalizedMethod || !trimmedValue) return null;
  return (
    STATIC_PAYMENT_ACCOUNTS.find(
      (item) =>
        item.bankCode === normalizedBank &&
        item.methodType === normalizedMethod &&
        item.accountValue === trimmedValue
    ) || null
  );
}

const METHOD_TYPES = ['PHONE', 'ACCOUNT'];
const DEPOSIT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];
const MAX_DEPOSIT_AMOUNT = 100_000;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

function normalizeBankCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  if (code === 'CPE') return 'CBE';
  if (code === 'DASHIN') return 'DASHEN';
  return BANKS[code] ? code : null;
}

function normalizeMethodType(value) {
  if (typeof value !== 'string') return null;
  const method = value.trim().toUpperCase();
  return METHOD_TYPES.includes(method) ? method : null;
}

function normalizeAccountValue(methodType, value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (methodType === 'PHONE') {
    return normalizePhoneNumber(trimmed);
  }
  if (methodType === 'ACCOUNT') {
    const cleaned = trimmed.replace(/[\s-]/g, '');
    return /^\d{6,30}$/.test(cleaned) ? cleaned : null;
  }
  return null;
}

function validatePaymentAccountInput(input = {}, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || input.bankCode !== undefined) {
    const bankCode = normalizeBankCode(input.bankCode);
    if (!bankCode) {
      errors.push('Select CBE or Dashen Bank.');
    } else {
      data.bankCode = bankCode;
      data.bankName = BANKS[bankCode].name;
    }
  }

  if (!partial || input.methodType !== undefined) {
    const methodType = normalizeMethodType(input.methodType);
    if (!methodType) {
      errors.push('Select Phone Number or Account Number.');
    } else {
      data.methodType = methodType;
    }
  }

  if (!partial || input.accountLabel !== undefined) {
    const label = typeof input.accountLabel === 'string' ? input.accountLabel.trim() : '';
    if (!label || label.length > 100) {
      errors.push('Enter an account holder name or label (up to 100 characters).');
    } else {
      data.accountLabel = label;
    }
  }

  if (!partial || input.accountValue !== undefined) {
    const method = data.methodType || normalizeMethodType(input.methodType);
    if (!method) {
      if (!partial) {
        // Already reported methodType error.
      } else {
        errors.push('methodType is required when updating accountValue.');
      }
    } else {
      const normalized = normalizeAccountValue(method, input.accountValue);
      if (!normalized) {
        errors.push(
          method === 'PHONE'
            ? 'Enter a valid phone number (e.g. 0912345678 or +251912345678).'
            : 'Enter a valid bank account number (6 to 30 digits).'
        );
      } else {
        data.accountValue = normalized;
      }
    }
  }

  if (input.isActive !== undefined) {
    if (typeof input.isActive !== 'boolean') {
      errors.push('isActive must be true or false.');
    } else {
      data.isActive = input.isActive;
    }
  }

  if (input.sortOrder !== undefined) {
    const sortOrder = Number(input.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
      errors.push('sortOrder must be a whole number from 0 to 9999.');
    } else {
      data.sortOrder = sortOrder;
    }
  }

  return errors.length ? { ok: false, errors, error: errors[0] } : { ok: true, data };
}

function parseDepositAmount(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * 100) / 100;
    if (Math.abs(rounded - value) > 1e-6) return null;
    return rounded >= 1 && rounded <= MAX_DEPOSIT_AMOUNT ? rounded : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 1 && num <= MAX_DEPOSIT_AMOUNT ? num : null;
  }
  return null;
}

function normalizePaymentReference(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return { error: 'Payment number must be text.' };
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length < 3 || trimmed.length > 120) {
    return { error: 'Payment number must be between 3 and 120 characters.' };
  }
  if (!/^[A-Za-z0-9\-_/.#:\s]+$/.test(trimmed)) {
    return { error: 'Payment number contains unsupported characters.' };
  }
  return trimmed;
}

function hasValidImageSignature(mime, buffer) {
  if (!buffer || buffer.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function parseScreenshotDataUrl(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    return { error: 'Screenshot must be a valid image.' };
  }
  const match = DATA_URL_RE.exec(value.trim());
  if (!match) {
    return { error: 'Screenshot must be a JPG, PNG, or WebP image.' };
  }
  const [, mime, base64] = match;
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > MAX_SCREENSHOT_BYTES) {
    return { error: 'Screenshot image must be 2 MB or smaller.' };
  }
  if (!hasValidImageSignature(mime, buffer)) {
    return { error: 'Screenshot file does not look like a valid image.' };
  }
  return {
    mime,
    dataUrl: `data:${mime};base64,${base64}`,
  };
}

function validateDepositRequestInput(input = {}) {
  const hasAccountId = input.paymentAccountId !== undefined && input.paymentAccountId !== null && input.paymentAccountId !== '';
  let paymentAccountId = null;
  let staticAccount = null;

  if (hasAccountId) {
    const parsedId = Number(input.paymentAccountId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return { ok: false, error: 'Select the exact bank phone number or account you paid to.' };
    }
    paymentAccountId = parsedId;
  } else {
    staticAccount = findStaticPaymentAccount(input.bankCode, input.methodType, input.accountValue);
    if (!staticAccount) {
      return { ok: false, error: 'Select the exact bank phone number or account you paid to.' };
    }
  }

  const hasAmount = input.amount !== undefined && input.amount !== null && input.amount !== '';
  let amount = null;
  if (hasAmount) {
    amount = parseDepositAmount(input.amount);
    if (amount === null) {
      return { ok: false, error: `Enter an amount between 1 and ${MAX_DEPOSIT_AMOUNT.toLocaleString()} Birr.` };
    }
  }

  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  if (!UUID_RE.test(requestId)) {
    return { ok: false, error: 'A valid request ID is required.' };
  }

  const reference = normalizePaymentReference(input.paymentReference);
  if (reference && typeof reference === 'object' && reference.error) {
    return { ok: false, error: reference.error };
  }

  const screenshot = parseScreenshotDataUrl(input.screenshotData);
  if (screenshot && screenshot.error) {
    return { ok: false, error: screenshot.error };
  }

  if (!reference && !screenshot) {
    return { ok: false, error: 'Upload a payment screenshot or enter your payment number.' };
  }

  return {
    ok: true,
    data: {
      paymentAccountId,
      staticAccount,
      amount,
      requestId,
      paymentReference: reference || null,
      screenshotData: screenshot ? screenshot.dataUrl : null,
      screenshotMime: screenshot ? screenshot.mime : null,
    },
  };
}

function normalizeDepositStatus(value) {
  if (typeof value !== 'string') return null;
  const status = value.trim().toUpperCase();
  return DEPOSIT_STATUSES.includes(status) ? status : null;
}

module.exports = {
  BANKS,
  STATIC_PAYMENT_ACCOUNTS,
  METHOD_TYPES,
  DEPOSIT_STATUSES,
  MAX_DEPOSIT_AMOUNT,
  MAX_SCREENSHOT_BYTES,
  normalizeBankCode,
  normalizeMethodType,
  normalizeAccountValue,
  findStaticPaymentAccount,
  validatePaymentAccountInput,
  parseDepositAmount,
  normalizePaymentReference,
  parseScreenshotDataUrl,
  validateDepositRequestInput,
  normalizeDepositStatus,
};
