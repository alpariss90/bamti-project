const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');

// Sans mois ni année : mois en cours
router.get('/index', dashboardController.index);
router.get('/index/:mois/:annee', dashboardController.index);
// Détail d'un bloc (modale), refonte F1
router.get('/detail/:bloc/:mois/:annee', dashboardController.detail);



module.exports = router;
