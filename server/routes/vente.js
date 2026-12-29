const express = require('express');
const router = express.Router();
const venteController = require('../controllers/venteController');
const { autorise } = require('../middleware/autorise');

// Liste des ventes
router.get('/index', venteController.list);

// Créer ou mettre à jour une vente via POST (JSON)
router.post('/createOrUpdate', venteController.createOrUpdate);

router.post('/createOrUpdateCaissier', venteController.createOrUpdateCaissier);

// Supprimer une vente — désactivé : une vente n'est jamais supprimée, seulement annulée (/annuler/:id).
// Route appelée par aucune vue ; la suppression ne restituait pas le stock d'eau.
// router.delete('/delete/:id', venteController.delete);

// Ajouter un versement
router.post('/AjouterVersement', venteController.ajouterVersement);

// Voir tous les versements d’un client
// Détail d'une vente et de ses versements (bouton « Détails » des redevables, des ventes et du caissier)
router.get('/versements/vente/:id', venteController.versementsVente);
// Ancienne page : tous les versements d'un client (plus de lien depuis le 2026-12-29)
router.get('/versements/:id_client', venteController.versementsClient);
router.get('/filtre', venteController.ventesFiltrees);


// Liste des redevable
router.get('/redevable', venteController.redevable);

// Liste des redevable
router.get('/redevable/print', venteController.redevableprint);

// Liste pour caissier
router.get('/index/caissier', venteController.caissier);


router.post('/annuler/:id', autorise('ventes.annuler'), venteController.annuler);
router.get('/annulees', venteController.annulees);

// QR code d'un bon d'enlèvement (image du reçu de vente, stock réel)
router.get('/bon-qr/:code', venteController.bonQr);


module.exports = router;
