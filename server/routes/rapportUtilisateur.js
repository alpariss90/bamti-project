const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/rapportUtilisateurController');

// Rapport journalier d'un utilisateur (accès : autorise('rapports.utilisateur') dans app.js — admin seulement)
// Choix de la date et de la personne
router.get('/index', ctrl.index);
// Le rapport (page imprimable / PDF) : ?date=AAAA-MM-JJ&user=ID
router.get('/voir', ctrl.voir);

module.exports = router;
