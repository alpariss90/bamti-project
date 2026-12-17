const express = require('express');
const router = express.Router();
const inventaireController = require('../controllers/inventaireController');
const { autorise } = require('../middleware/autorise');
// Consulter : 'stock.inventaires' (app.js) ; saisir un comptage : 'stock.inventaire' (usine, gestionnaire en secours)

router.get('/index', inventaireController.index);
// Étape A → B : le comptage est comparé au stock calculé, rien n'est encore enregistré
router.post('/verifier', autorise('stock.inventaire'), inventaireController.verifier);
// Étape B : validation, l'écart devient un ajustement
router.post('/valider', autorise('stock.inventaire'), inventaireController.valider);

module.exports = router;
