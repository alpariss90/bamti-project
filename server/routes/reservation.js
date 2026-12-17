const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/reservationController');

router.get('/index',        ctrl.index);
router.post('/create',      ctrl.create);
router.post('/livrer/:id',  ctrl.livrer);
router.get('/jour',         ctrl.jour);
router.get('/non-livrees',  ctrl.nonLivrees);
router.get('/livrees',      ctrl.livrees);

// Feuilles de tournée (Étape 3, fonctionnalité 4) : imprimer = créer la tournée ; réimprimer ; annuler (gestion)
const tourneeController = require('../controllers/tourneeController');
const { autorise } = require('../middleware/autorise');
router.post('/tournee',             tourneeController.creer('reservation'));
router.get('/tournee/:id/feuille',  tourneeController.feuille('reservation'));
router.post('/tournee/:id/annuler', autorise('tournees.annuler'), tourneeController.annuler('reservation'));

module.exports = router;
