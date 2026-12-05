const express = require('express');
const router = express.Router();
const revendeurController = require('../controllers/revendeurController');
const recetteController   = require('../controllers/revendeurRecetteController');
const syncController      = require('../controllers/syncRevendeurController');
const suiviController     = require('../controllers/suiviRevendeurController');
const { autorise } = require('../middleware/autorise');

// Liste
router.get('/index', revendeurController.list);

// Créer ou modifier
router.post('/createOrUpdate', revendeurController.createOrUpdate);

// Détail
router.get('/detail/:id', revendeurController.detail);

// Suppression logique
router.post('/delete/:id', revendeurController.delete);

// Recette du jour (admin)
router.get('/recette/jour',     recetteController.recetteJour);

// Recette par période (admin)
router.get('/recette/periode',  recetteController.recettePeriode);

// Synchronisation données tmp → tables principales
// Suivi des revendeurs (journées, chiffres, remises, retours) ; validation manuelle seulement pour les anciennes
// données sans journée (admin)
router.get('/sync',  syncController.showForm);
router.post('/sync', autorise('revendeurs.rattrapage'), syncController.syncData);

// Dettes des revendeurs (en sachets) : par revendeur, puis détail par jour
router.get('/dettes', suiviController.dettes);
router.get('/dettes/:id', suiviController.dettesRevendeur);

// À vérifier (admin) : anomalies de retour, clôtures de secours
router.get('/verifier', autorise('revendeurs.verifier'), suiviController.aVerifier);
router.post('/verifier/anomalie/:id', autorise('revendeurs.verifier'), suiviController.verifierAnomalie);
router.post('/verifier/secours/:id', autorise('revendeurs.verifier'), suiviController.verifierSecours);
router.post('/verifier/operation/:id', autorise('revendeurs.verifier'), suiviController.verifierOperation);
router.post('/verifier/livraison/:id', autorise('revendeurs.verifier'), suiviController.verifierLivraison);
router.post('/verifier/envoi/:id', autorise('revendeurs.verifier'), suiviController.verifierEnvoiForce);
// Envois refusés de l'application revendeur (correction G1, F2) : gestionnaire, admin
router.get('/envois-refuses', autorise('revendeurs.envois'), suiviController.envoisRefuses);
router.post('/envois-refuses/:id/forcer', autorise('revendeurs.envois'), suiviController.forcerEnvoi);
router.post('/envois-refuses/:id/rejeter', autorise('revendeurs.envois'), suiviController.rejeterEnvoi);

module.exports = router;
