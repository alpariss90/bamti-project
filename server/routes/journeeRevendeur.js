const express = require('express');
const router = express.Router();
const { autorise } = require('../middleware/autorise');
const ctrl = require('../controllers/journeeRevendeurController');

// Revendeurs du jour (accès : autorise('journees_revendeur') dans app.js — admin, gestionnaire, magasinier)
router.get('/index', ctrl.index);

// Admin, gestionnaire : valider une demande (quantité + bonus → bon), la modifier ou l'annuler avant chargement
router.post('/valider/:id', autorise('journees_revendeur.valider'), ctrl.valider);
router.post('/modifier/:id', autorise('journees_revendeur.valider'), ctrl.modifier);
router.post('/annuler/:id', autorise('journees_revendeur.valider'), ctrl.annuler);

// Gestionnaire, magasinier : demande de secours (téléphone en panne)
router.post('/demande', autorise('journees_revendeur.demande'), ctrl.demande);

// Gestionnaire, magasinier : chargement (bon retiré en totalité), par la ligne ou par le numéro du bon
router.post('/charger', autorise('journees_revendeur.charger'), ctrl.charger);

// Admin, gestionnaire : clôture de secours (le revendeur n'a aucun téléphone)
router.get('/secours/:id', autorise('journees_revendeur.secours'), ctrl.secoursForm);
router.post('/secours/:id', autorise('journees_revendeur.secours'), ctrl.secours);

// Gestionnaire, magasinier : retour du soir d'une journée clôturée (y compris d'un jour précédent)
router.get('/retour/:id', autorise('journees_revendeur.retour'), ctrl.retourForm);
router.post('/retour/:id', autorise('journees_revendeur.retour'), ctrl.retour);

module.exports = router;
