// Suivi des bonus clients (fonctionnalité 6) — monté sur /bonus avec le droit « bonus.suivi » (admin seulement).
const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/bonusSuiviController');

router.get('/detail', ctrl.detail);
router.get('/situation', ctrl.situation);

module.exports = router;
