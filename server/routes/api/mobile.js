/**
 * Routes API mobile — Données revendeur
 * Toutes protégées par JWT (authJwt middleware)
 */
const express = require('express');
const router  = express.Router();
const authJwt = require('../../middleware/authJwt');
const ctrl    = require('../../controllers/mobileDataController');

// ── Clients ────────────────────────────────────────────────────────────────────
// Liste initiale (sync au démarrage)
router.get('/clients',            authJwt, ctrl.getClients);
router.get('/bootstrap',          authJwt, ctrl.bootstrap);
// Ajouter un client (créé par le revendeur)
router.post('/clients',           authJwt, ctrl.createClient);
// Modifier un client (uniquement si créé par ce revendeur)
router.put('/clients/:id',        authJwt, ctrl.updateClient);
// Supprimer logiquement un client (uniquement si créé par ce revendeur et sans vente)
router.delete('/clients/:id',     authJwt, ctrl.deleteClient);

// ── Redevables (ventes non soldées du revendeur) ───────────────────────────────
router.get('/redevables',         authJwt, ctrl.getRedevables);

// ── Ventes ─────────────────────────────────────────────────────────────────────
// Créer une vente directement dans les ventes officielles — désactivé (2026-11-26) : elle contournerait
// la journée du revendeur (chargement, reste à vendre, clôture). L'application passe par /sync.
// router.post('/ventes',            authJwt, ctrl.createVente);
// Modifier / supprimer une vente — désactivé : une vente n'est jamais modifiée ni supprimée,
// et l'application revendeur n'appelle pas ces routes.
// router.put('/ventes/:id',         authJwt, ctrl.updateVente);
// router.delete('/ventes/:id',      authJwt, ctrl.deleteVente);

// ── Paiements ──────────────────────────────────────────────────────────────────
// Ajouter un paiement directement — désactivé (2026-11-26), même raison : l'application passe par /sync.
// router.post('/paiements',         authJwt, ctrl.createPaiement);

// ── Journée du revendeur (Étape 1 bis) : demande, état, clôture avec remise d'argent ───────
// Règles : services/journeeRevendeur.js et services/caisse.js
const journee = require('../../controllers/mobileJourneeController');
router.get('/journee',                    authJwt, journee.etat);
router.post('/journee/demande',           authJwt, journee.demander);
router.put('/journee/demande',            authJwt, journee.modifierDemande);
router.delete('/journee/demande',         authJwt, journee.annulerDemande);
router.post('/journee/cloturer',          authJwt, journee.cloturer);
router.post('/journee/remise/annuler',    authJwt, journee.annulerRemise);
router.post('/journee/remise/renvoyer',   authJwt, journee.renvoyerRemise);

// Commandes livrées par les revendeurs (F1) : liste, prendre en charge, renoncer (Internet obligatoire)
// Règles : services/commandesRevendeur.js
const commandesMobile = require('../../controllers/mobileCommandesController');
router.get('/commandes',                  authJwt, commandesMobile.liste);
router.post('/commandes/:id/prendre',     authJwt, commandesMobile.prendre);
router.post('/commandes/:id/renoncer',    authJwt, commandesMobile.renoncer);

// ── Synchronisation des données offline → serveur ─────────────────────────────
router.post('/sync',              authJwt, ctrl.sync);

// ── Rapports ──────────────────────────────────────────────────────────────────
router.get('/recette/jour',       authJwt, ctrl.recetteJour);
router.get('/recette/periode',    authJwt, ctrl.recettePeriode);

// ── Restauration données (changement de device) ────────────────────────────────
router.get('/restore',            authJwt, ctrl.restore);

module.exports = router;
