'use strict';

const { verifyTelegramInitData } = require('../config/telegramAuth');
const { upsertPlayer } = require('../repositories/playerRepository');
const {
  listPaymentAccounts,
  getPaymentAccountById,
  createPaymentAccount,
  updatePaymentAccount,
  deletePaymentAccount,
  createDepositRequest,
  listPlayerDepositRequests,
  getPlayerDepositRequestById,
  listAdminDepositRequests,
  getAdminDepositRequestById,
  reviewDepositRequest,
} = require('../repositories/paymentRepository');
const {
  validatePaymentAccountInput,
  validateDepositRequestInput,
  parseDepositAmount,
  normalizeDepositStatus,
  MAX_DEPOSIT_AMOUNT,
} = require('../domain/paymentInput');

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function parsePositiveId(value, label = 'ID') {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw badRequest(`Invalid ${label}.`);
  }
  return id;
}

async function resolveVerifiedPlayer(initData) {
  const identity = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  const player = await upsertPlayer(identity);
  if (player.is_banned) {
    const error = new Error('This account cannot access deposits.');
    error.code = 'PLAYER_BANNED';
    error.status = 403;
    throw error;
  }
  return player;
}

// Player-facing use cases

async function getActivePaymentAccounts(initData) {
  await resolveVerifiedPlayer(initData);
  const accounts = await listPaymentAccounts({ activeOnly: true });
  return { accounts };
}

async function getMyDeposits(initData) {
  const player = await resolveVerifiedPlayer(initData);
  const deposits = await listPlayerDepositRequests(player.telegram_id);
  return { deposits };
}

async function getMyDepositById(initData, depositId) {
  const player = await resolveVerifiedPlayer(initData);
  const id = parsePositiveId(depositId, 'deposit ID');
  const deposit = await getPlayerDepositRequestById(player.telegram_id, id);
  return { deposit };
}

async function submitDepositRequest(initData, payload) {
  const player = await resolveVerifiedPlayer(initData);
  const validation = validateDepositRequestInput(payload);
  if (!validation.ok) {
    throw badRequest(validation.error);
  }

  const {
    paymentAccountId,
    staticAccount,
    amount,
    requestId,
    paymentReference,
    screenshotData,
    screenshotMime,
  } = validation.data;
  const result = await createDepositRequest({
    requestKey: `deposit:${player.telegram_id}:${requestId}`,
    telegramId: player.telegram_id,
    paymentAccountId,
    staticAccount,
    amount,
    paymentReference,
    screenshotData,
    screenshotMime,
  });
  return result;
}

// Admin use cases

async function listAllPaymentAccountsForAdmin() {
  const accounts = await listPaymentAccounts({ activeOnly: false });
  return { accounts };
}

async function createPaymentAccountForAdmin(payload, adminTelegramId) {
  const validation = validatePaymentAccountInput(payload, { partial: false });
  if (!validation.ok) {
    throw badRequest(validation.error);
  }
  const account = await createPaymentAccount({
    ...validation.data,
    createdBy: adminTelegramId || null,
  });
  return { account };
}

async function updatePaymentAccountForAdmin(idValue, payload) {
  const id = parsePositiveId(idValue, 'payment account ID');
  const existing = await getPaymentAccountById(id);
  if (!existing) {
    const error = new Error('Payment account not found.');
    error.code = 'PAYMENT_ACCOUNT_NOT_FOUND';
    throw error;
  }

  const mergedForValidation = {
    ...payload,
    ...(payload.accountValue !== undefined && payload.methodType === undefined
      ? { methodType: existing.methodType }
      : {}),
  };

  const validation = validatePaymentAccountInput(mergedForValidation, { partial: true });
  if (!validation.ok) {
    throw badRequest(validation.error);
  }

  // If methodType changed without passing a new accountValue, validate the existing value against the new type.
  if (validation.data.methodType && validation.data.methodType !== existing.methodType && validation.data.accountValue === undefined) {
    const recheck = validatePaymentAccountInput(
      { methodType: validation.data.methodType, accountValue: existing.accountValue },
      { partial: true }
    );
    if (!recheck.ok) {
      throw badRequest(recheck.error);
    }
    validation.data.accountValue = recheck.data.accountValue;
  }

  const account = await updatePaymentAccount(id, validation.data);
  return { account };
}

async function deletePaymentAccountForAdmin(idValue) {
  const id = parsePositiveId(idValue, 'payment account ID');
  return deletePaymentAccount(id);
}

async function listDepositRequestsForAdmin({ status, q } = {}) {
  let normalizedStatus = null;
  if (status && status !== 'ALL') {
    normalizedStatus = normalizeDepositStatus(status);
    if (!normalizedStatus) {
      throw badRequest('Invalid deposit status filter.');
    }
  }
  const deposits = await listAdminDepositRequests({ status: normalizedStatus, search: q || '' });
  return { deposits };
}

async function getDepositRequestForAdmin(idValue) {
  const id = parsePositiveId(idValue, 'deposit ID');
  const deposit = await getAdminDepositRequestById(id);
  return { deposit };
}

async function reviewDepositRequestForAdmin(idValue, { action, adminTelegramId, rejectionReason, amount }) {
  const id = parsePositiveId(idValue, 'deposit ID');
  const normalizedAction = typeof action === 'string' ? action.trim().toLowerCase() : '';
  if (normalizedAction !== 'approve' && normalizedAction !== 'reject') {
    throw badRequest('Action must be approve or reject.');
  }
  const safeAdminId = String(adminTelegramId || '');
  if (!/^\d{1,20}$/.test(safeAdminId)) {
    throw badRequest('A valid admin Telegram ID is required.');
  }

  let approvedAmount = null;
  if (normalizedAction === 'approve' && amount !== undefined && amount !== null && amount !== '') {
    approvedAmount = parseDepositAmount(amount);
    if (approvedAmount === null) {
      throw badRequest(`Enter an amount between 1 and ${MAX_DEPOSIT_AMOUNT.toLocaleString()} Birr.`);
    }
  }

  let cleanReason = null;
  if (normalizedAction === 'reject') {
    cleanReason = typeof rejectionReason === 'string' ? rejectionReason.trim() : '';
    if (!cleanReason || cleanReason.length > 500) {
      throw badRequest('Enter a rejection reason (up to 500 characters).');
    }
  }

  return reviewDepositRequest({
    id,
    action: normalizedAction,
    adminTelegramId: safeAdminId,
    rejectionReason: cleanReason,
    amount: approvedAmount,
  });
}

module.exports = {
  getActivePaymentAccounts,
  getMyDeposits,
  getMyDepositById,
  submitDepositRequest,
  listAllPaymentAccountsForAdmin,
  createPaymentAccountForAdmin,
  updatePaymentAccountForAdmin,
  deletePaymentAccountForAdmin,
  listDepositRequestsForAdmin,
  getDepositRequestForAdmin,
  reviewDepositRequestForAdmin,
};
