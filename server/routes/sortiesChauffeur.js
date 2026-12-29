const express = require('express');
const router = express.Router();
const { autorise } = require('../middleware/autorise');
const ctrl = require('../controllers/sortieChauffeurController');

// Sorties chauffeur : pas de droit commun au module (app.js), chaque page a le sien.
// Page de l'admin : voir les sorties d'un jour
router.get('/index', autorise('sorties'), ctrl.index);
// Autoriser une sortie, la modifier ou l'annuler avant le chargement : admin
router.post('/create', autorise('sorties.gerer'), ctrl.create);
router.post('/modifier/:id', autorise('sorties.gerer'), ctrl.modifier);
router.post('/annuler/:id', autorise('sorties.gerer'), ctrl.annuler);
// Caisse (F3) : sorties autorisées du jour, bon à imprimer et à remettre au chauffeur
router.get('/caisse', autorise('sorties.imprimer'), ctrl.caisse);
router.get('/bon/:id', autorise('sorties.imprimer'), ctrl.bon);
// Usine (F4, web en secours de l'application) : depuis l'écran « Retrait de sachets », puis retour à ce bon
router.post('/charger', autorise('sorties.charger'), ctrl.charger);
router.post('/retour', autorise('sorties.retour'), ctrl.retour);
// Répartition (F6, admin et gestionnaire) : sorties rentrées, fiche d'une sortie (formulaire ou ventes), validation
router.get('/repartition', autorise('sorties.repartir'), ctrl.repartition);
router.get('/sortie/:id', autorise('sorties.repartir'), ctrl.fiche);
router.post('/repartir/:id', autorise('sorties.repartir'), ctrl.repartir);
// Historique (F8, admin et gestionnaire) : période, chauffeur ; ?imprimer=1 = version imprimable
router.get('/historique', autorise('sorties.historique'), ctrl.historique);

module.exports = router;
