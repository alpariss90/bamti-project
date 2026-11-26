const express = require('express');
const router = express.Router();
const inventaireController = require('../controllers/inventaireController');

// Inventaire du stock d'eau (accès : autorise('stock.inventaire') dans app.js — admin, gestionnaire)
router.get('/index', inventaireController.index);
// Étape A → B : le comptage est comparé au stock calculé, rien n'est encore enregistré
router.post('/verifier', inventaireController.verifier);
// Étape B : validation, l'écart devient un ajustement
router.post('/valider', inventaireController.valider);

module.exports = router;
