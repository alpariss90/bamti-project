const express = require('express');
const router = express.Router();
const membreController = require('../controllers/membreController');

// Membres de la famille (accès : autorise('membres') dans app.js, admin seulement)
router.get('/index', membreController.list);
router.post('/createOrUpdate', membreController.createOrUpdate);
router.post('/activer/:id', membreController.basculerActif);
// Plafonds jour / semaine / mois (Étape 4, fonctionnalité 3)
router.post('/plafonds/:id', membreController.plafonds);
// Exceptions (Étape 4, fonctionnalité 5)
router.post('/exception/:id', membreController.accorderException);
router.post('/exception/annuler/:mouvement', membreController.annulerException);
// Statistiques de la famille (Étape 4, fonctionnalité 6)
router.get('/statistiques', membreController.statistiques);
router.get('/statistiques/:id', membreController.statistiquesMembre);

module.exports = router;
