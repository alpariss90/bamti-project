const express = require('express');
const router = express.Router();
const carteController = require('../controllers/carteController');

// Cartes à code-barres (accès : autorise('cartes') dans app.js ; cartes famille : droit 'membres' en plus)
// Imprimer une ou plusieurs cartes (créées si besoin) : un seul document, 2 pages au format carte par carte
router.post('/imprimer', carteController.imprimer);

// Carte perdue ou abîmée : nouvelle carte, nouveau numéro
router.post('/remplacer', carteController.remplacer);

module.exports = router;
