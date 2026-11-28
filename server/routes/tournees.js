// Suivi des tournées sur le web (Étape 3, fonctionnalité 7) — monté sur /tournees avec le droit « tournees.suivi ».
const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/suiviTourneeController');
const { autorise } = require('../middleware/autorise');

router.get('/index', ctrl.liste);
router.get('/:id', ctrl.detail);
router.get('/:id/feuille', ctrl.feuille);
// Départ et retour en secours (tablette en panne) : usine et gestionnaire
router.post('/:id/depart', autorise('tournees.secours'), ctrl.depart);
router.post('/:id/retour', autorise('tournees.secours'), ctrl.retour);

module.exports = router;
