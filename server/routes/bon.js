const express = require('express');
const router = express.Router();
const bonController = require('../controllers/bonController');

// Bons non soldés : sachets payés pas encore retirés (accès : autorise('stock.bons') dans app.js)
router.get('/index', bonController.nonSoldes);

module.exports = router;
