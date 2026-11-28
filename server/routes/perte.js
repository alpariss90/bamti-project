const express = require('express');
const router = express.Router();
const { autorise } = require('../middleware/autorise');
const perteController = require('../controllers/perteController');

// Pertes et casse (stock réel) — consulter : autorise('stock.pertes') dans app.js (admin, gestionnaire, usine)
router.get('/index', perteController.index);
// Saisir une perte : usine (gestionnaire en secours) ; la page se consulte avec 'stock.pertes' (app.js)
router.post('/create', autorise('stock.perte'), perteController.create);
// Annulation d'une perte saisie par erreur : admin seulement
router.post('/annuler/:id', autorise('stock.perte.annuler'), perteController.annuler);

module.exports = router;
