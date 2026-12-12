const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/serviceUsineController');

// Services de l'usine (accès : autorise('services_usine') dans app.js — admin, gestionnaire)
router.get('/index', ctrl.index);
// Rapport d'un service : toutes les opérations de la personne pendant son service (page imprimable / PDF)
router.get('/rapport/:id', ctrl.rapport);
// Ouvrir le service d'une personne du profil usine
router.post('/ouvrir', ctrl.ouvrir);
// Confirmer la fermeture (seulement après « Terminer mon service » sur la tablette)
router.post('/confirmer/:id', ctrl.confirmer);

module.exports = router;
