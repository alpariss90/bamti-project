const express = require('express');
const router = express.Router();
const { autorise } = require('../middleware/autorise');
const perteController = require('../controllers/perteController');

// Pertes et casse (stock réel) — accès : autorise('stock.perte') dans app.js (admin, gestionnaire)
router.get('/index', perteController.index);
router.post('/create', perteController.create);
// Annulation d'une perte saisie par erreur : admin seulement
router.post('/annuler/:id', autorise('stock.perte.annuler'), perteController.annuler);

module.exports = router;
