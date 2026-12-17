// Lire une carte à la caisse (Étape 4, fonctionnalité 2) — monté sur /caisse-cartes avec le droit « cartes.lire ».
const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/carteCaisseController');

const { autorise } = require('../middleware/autorise');

router.get('/lire', ctrl.lire);
// Famille (Étape 4 F4) : doter → bon imprimé ; réimprimer ; annuler (admin, gestionnaire)
router.post('/doter', autorise('cartes.doter'), ctrl.doter);
router.get('/bon/:id', ctrl.bon);
router.post('/bon/:id/annuler', autorise('cartes.annuler'), ctrl.annulerBon);
// Exceptions (Étape 4 F5) : admin seul
router.post('/exception', autorise('cartes.exception'), ctrl.accorderException);
router.post('/exception/:id/annuler', autorise('cartes.exception'), ctrl.annulerException);
// Carte client : chargement (Étape 4 F7) → reçu imprimé
router.post('/charger', autorise('cartes.charger'), ctrl.charger);
router.get('/recu/:id', ctrl.recu);
// Carte client : retrait (Étape 4 F8) → bon imprimé ; réimprimer ; annuler (admin, gestionnaire)
router.post('/retirer', autorise('cartes.retirer'), ctrl.retirer);
router.get('/bon-client/:id', ctrl.bonClient);
router.post('/bon-client/:id/annuler', autorise('cartes.annuler'), ctrl.annulerBonClient);
// Relevé de la carte client et annulation d'un chargement (Étape 4 F9)
router.get('/releve/:client', ctrl.releve);
router.post('/chargement/:id/annuler', autorise('cartes.annuler_chargement'), ctrl.annulerChargement);

module.exports = router;
