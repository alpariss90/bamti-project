const express = require('express');
const router = express.Router();
const commandeController = require('../controllers/commandeController');
const tourneeController = require('../controllers/tourneeController');
const { autorise } = require('../middleware/autorise');

router.get('/index', commandeController.list);
router.get('/jour', commandeController.jour);
router.post('/createOrUpdate', commandeController.createOrUpdate);
router.post('/delete/:id', commandeController.delete);
router.post('/valider/:id', autorise('commandes.valider'), commandeController.valider);
// Commandes livrées par les revendeurs (F1) : libérer une prise en charge (admin, gestionnaire ; motif)
router.post('/liberer/:id', autorise('commandes.gerer'), commandeController.liberer);

// Feuilles de tournée (Étape 3, fonctionnalité 3) : imprimer = créer la tournée ; réimprimer ; annuler (gestion)
// Création réservée à l'admin et au gestionnaire (bonus clients F4) ; le caissier réimprime seulement
router.post('/tournee', autorise('tournees.creer_commande'), tourneeController.creer('commande'));
router.get('/tournee/:id/feuille', tourneeController.feuille('commande'));
router.post('/tournee/:id/annuler', autorise('commandes.gerer'), tourneeController.annuler('commande'));

module.exports = router;
