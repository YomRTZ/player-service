'use strict';

// playerRoutes.js — public HTTP glue for the player-service; logic lives in use-cases.

const express = require('express');
const { getProfile, registerContactFromInitData } = require('../use-cases/playerUseCases');
const {
  getActivePaymentAccounts,
  getMyDeposits,
  getMyDepositById,
  submitDepositRequest,
} = require('../use-cases/paymentUseCases');

const router = express.Router();

// Load the caller's profile (auth via X-Telegram-Init-Data).
router.get('/me', async (req, res, next) => {
  try {
    res.json(await getProfile(req.get('X-Telegram-Init-Data')));
  } catch (error) {
    next(error);
  }
});

// Register or update the caller's phone number.
router.post('/register-contact', async (req, res, next) => {
  try {
    res.status(201).json(await registerContactFromInitData(
      req.get('X-Telegram-Init-Data'),
      req.body?.phoneNumber
    ));
  } catch (error) {
    next(error);
  }
});

// List active bank phone numbers and account numbers (CBE & Dashen Bank).
router.get('/payment-accounts', async (req, res, next) => {
  try {
    res.json(await getActivePaymentAccounts(req.get('X-Telegram-Init-Data')));
  } catch (error) {
    next(error);
  }
});

// List the caller's own deposit requests (without full screenshot blobs).
router.get('/deposits', async (req, res, next) => {
  try {
    res.json(await getMyDeposits(req.get('X-Telegram-Init-Data')));
  } catch (error) {
    next(error);
  }
});

// Load a single deposit request belonging to the caller (including screenshot).
router.get('/deposits/:id', async (req, res, next) => {
  try {
    res.json(await getMyDepositById(req.get('X-Telegram-Init-Data'), req.params.id));
  } catch (error) {
    next(error);
  }
});

// Submit a deposit request with selected bank phone/account and screenshot or payment number.
router.post('/deposits', async (req, res, next) => {
  try {
    const result = await submitDepositRequest(req.get('X-Telegram-Init-Data'), req.body || {});
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
