const express = require('express');
const router = express.Router();
const stockSachetController = require('../controllers/stockSachetController');
const { autorise } = require('../middleware/autorise');

// GET /stock-sachet/index
router.get('/index', stockSachetController.form);

// POST /stock-sachet/create — enregistrer une production : usine (gestionnaire en secours) ; l'admin consulte
router.post('/create', autorise('stock_sachet.produire'), stockSachetController.create);

// GET /stock-sachet/statistiques
router.get('/statistiques', stockSachetController.statistiques);

module.exports = router;
