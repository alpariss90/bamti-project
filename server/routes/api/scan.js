/**
 * Routes API de l'application de scan (Étape 2) — profils usine et gestionnaire, jeton « scan ».
 * Chaque action vérifie en plus son droit précis (config/permissions.js).
 */
const express = require('express');
const router = express.Router();
const { authScan, exigerDroit, exigerServiceOuvert } = require('../../middleware/authScan');
const ctrl = require('../../controllers/scanController');
const { heureServeur } = require('../../middleware/heureServeur');

// Heure et fuseau du serveur dans chaque réponse (contrôle de l'horloge de la tablette, fonctionnalité 8)
router.use(heureServeur);

// Connexion (usine, gestionnaire)
router.post('/auth/login', ctrl.login);
// Changer son mot de passe (en ligne obligatoire ; vaut pour le compte entier, web compris)
router.post('/auth/change-password', authScan, ctrl.changerMotDePasse);

// Services de l'usine (2026-12-12) : état du service de la personne ; « Terminer mon service » (la tablette a tout
// envoyé avant) ; annuler la fin tant que le gestionnaire n'a pas confirmé. Toute opération (POST ci-dessous) exige
// le service ouvert du profil usine (exigerServiceOuvert ; règle active selon config/usine.js).
const services = require('../../controllers/scanServiceController');
router.get('/service', authScan, services.etat);
router.post('/service/terminer', authScan, services.terminer);
router.post('/service/annuler-fin', authScan, services.annulerFin);

// Lire un bon scanné (usine, gestionnaire)
router.get('/bons/:code', authScan, exigerDroit('scan.consulter'), ctrl.lireBon);

// Remettre des sachets / enregistrer un retour sur un bon (usine seule)
router.post('/bons/enlever', authScan, exigerDroit('stock.scanner'), exigerServiceOuvert, ctrl.enlever);
router.post('/bons/retourner', authScan, exigerDroit('stock.scanner'), exigerServiceOuvert, ctrl.retourner);

// Copie des bons ouverts pour le hors ligne, et envoi groupé des opérations faites hors ligne (usine seule)
router.get('/bons-ouverts', authScan, exigerDroit('stock.scanner'), ctrl.bonsOuverts);
router.post('/sync', authScan, exigerDroit('stock.scanner'), exigerServiceOuvert, ctrl.sync);

// Opérations du jour de la personne connectée (usine, gestionnaire)
router.get('/mes-operations', authScan, exigerDroit('scan.consulter'), ctrl.mesOperations);

// ── Revendeurs (en ligne obligatoire) ──────────────────────────────────────────
const revendeurs = require('../../controllers/scanRevendeurController');
// Liste du jour : à charger, chargés, retours à faire (usine ; gestionnaire en consultation)
router.get('/revendeurs', authScan, exigerDroit('scan.consulter'), revendeurs.liste);
// Charger un revendeur par le numéro de son bon (usine seule)
router.post('/revendeurs/charger', authScan, exigerDroit('journees_revendeur.charger'), exigerServiceOuvert, revendeurs.charger);
// Retour du soir : préparer (chiffres, rien de prérempli) puis enregistrer (usine seule)
router.get('/revendeurs/retour/:journee', authScan, exigerDroit('journees_revendeur.retour'), revendeurs.preparerRetour);
router.post('/revendeurs/retour/:journee', authScan, exigerDroit('journees_revendeur.retour'), exigerServiceOuvert, revendeurs.enregistrerRetour);

// ── Production, pertes, inventaire, stock du moment (usine ; gestionnaire en secours) ──
const stock = require('../../controllers/scanStockController');
// Stock du moment (physique, réservé par les bons, disponible)
router.get('/stock', authScan, exigerDroit('scan.consulter'), stock.stock);
// Production : saisie (hors ligne possible, uuid) et productions du jour
router.post('/production', authScan, exigerDroit('stock_sachet.produire'), exigerServiceOuvert, stock.produire);
router.get('/production', authScan, exigerDroit('scan.consulter'), stock.productionsDuJour);
// Pertes et casse : saisie (hors ligne possible, uuid) et pertes du jour ; l'annulation reste sur le web (admin)
router.post('/pertes', authScan, exigerDroit('stock.perte'), exigerServiceOuvert, stock.perdre);
router.get('/pertes', authScan, exigerDroit('scan.consulter'), stock.pertesDuJour);
// Inventaire (en ligne obligatoire) : vérifier le comptage (écart montré après), puis valider
router.post('/inventaire/verifier', authScan, exigerDroit('stock.inventaire'), exigerServiceOuvert, stock.verifierInventaire);
router.post('/inventaire/valider', authScan, exigerDroit('stock.inventaire'), exigerServiceOuvert, stock.validerInventaire);

// ── Tournées de livraison (Étape 3, fonctionnalité 5 ; en ligne obligatoire) ──────────
const tournees = require('../../controllers/scanTourneeController');
// Code scanné : « bon » ou « tournée » (même format de QR) ; lecture d'une tournée ; liste du jour
router.get('/lire/:code', authScan, exigerDroit('scan.consulter'), tournees.lire);
router.get('/tournees', authScan, exigerDroit('scan.consulter'), tournees.liste);
router.get('/tournees/:code', authScan, exigerDroit('scan.consulter'), tournees.tournee);
// Départ (chargement) et retour : usine seule
router.post('/tournees/:code/depart', authScan, exigerDroit('stock.scanner'), exigerServiceOuvert, tournees.depart);
router.post('/tournees/:code/retour', authScan, exigerDroit('stock.scanner'), exigerServiceOuvert, tournees.retour);

// ── Sorties chauffeur (fonctionnalité 5 ; en ligne obligatoire) ─────────────────────
const sorties = require('../../controllers/scanSortieController');
// À charger aujourd'hui et en ville ; lecture d'une sortie par le numéro de son bon (usine, gestionnaire)
router.get('/sorties', authScan, exigerDroit('scan.consulter'), sorties.liste);
router.get('/sorties/:code', authScan, exigerDroit('scan.consulter'), sorties.lire);
// Chargement en totalité et retour (sachets ramenés) : usine seule
router.post('/sorties/charger', authScan, exigerDroit('sorties.charger'), exigerServiceOuvert, sorties.charger);
router.post('/sorties/retour', authScan, exigerDroit('sorties.retour'), exigerServiceOuvert, sorties.retour);

module.exports = router;
