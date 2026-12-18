'use strict';

// playerRoutes.js — public HTTP glue for the player-service; logic lives in use-cases.

const express = require('express');
const { getProfile, registerContactFromInitData } = require('../use-cases/playerUseCases');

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

module.exports = router;
