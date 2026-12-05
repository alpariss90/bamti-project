const express = require('express');
const router = express.Router();
const personnelAvanceController = require('../controllers/personnelAvanceController');

// Afficher la liste des avances
router.get('/index', personnelAvanceController.list);

// Créer une avance (POST depuis formulaire)
router.post('/create', personnelAvanceController.create);

// Relevé de salaire du mois : un agent, ou tous (un par page)
router.get('/releve/:id', personnelAvanceController.releve);
router.get('/releves', personnelAvanceController.releves);

module.exports = router;
