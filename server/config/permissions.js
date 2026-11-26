// Table des droits : pour chaque permission, les profils qui l'ont.
// Les routes l'utilisent via autorise('permission') (middleware/autorise.js)
// et les vues via peut('permission') pour afficher ou cacher menus et boutons.
//
// Pour donner ou retirer un droit, modifier la liste de profils ici : rien d'autre à changer.

module.exports = {
  // ── Accès aux modules (routes montées dans app.js) ───────────────────────────
  // 'accueil' est vérifié sur toutes les pages web (app.use('/') s'applique à toutes les URL)
  accueil:            ['admin', 'gestionnaire', 'caissier', 'visualisation', 'magasinier'],
  dashboard:          ['admin', 'gestionnaire', 'caissier', 'visualisation'],
  users:              ['admin'],
  personnes:          ['admin', 'gestionnaire'],
  personnel:          ['admin', 'gestionnaire'],
  commandes:          ['admin', 'gestionnaire', 'caissier'],
  type_depense:       ['admin', 'gestionnaire'],
  depenses:           ['admin', 'gestionnaire'],
  engin:              ['admin', 'gestionnaire'],
  profil:             ['admin'],
  conge:              ['admin', 'gestionnaire'],
  planification:      ['admin', 'gestionnaire'],
  ventes:             ['admin', 'gestionnaire', 'caissier'],
  montant_personnel:  ['admin'],
  personnel_avance:   ['admin'],
  salaire:            ['admin'],
  mvt_matieres:       ['admin', 'gestionnaire', 'magasinier'],
  materiel:           ['admin', 'gestionnaire', 'magasinier'],
  facture:            ['admin', 'gestionnaire', 'caissier'],
  stock_sachet:       ['admin', 'gestionnaire'],
  tickets:            ['admin', 'gestionnaire', 'caissier'],
  revendeurs:         ['admin', 'gestionnaire'],
  // Revendeurs : valider à la main les anciennes données (ventes envoyées avant la journée du revendeur)
  'revendeurs.rattrapage':       ['admin'],
  // Revendeurs : vérifier les anomalies de retour et les clôtures de secours (page « À vérifier »)
  'revendeurs.verifier':         ['admin'],
  // Journée du revendeur (page « Revendeurs du jour », /journees-revendeur) : consulter
  journees_revendeur: ['admin', 'gestionnaire', 'magasinier'],
  mdp:                ['admin', 'gestionnaire', 'caissier', 'visualisation'],
  backup:             ['admin', 'gestionnaire'],
  reservations:       ['admin', 'gestionnaire', 'caissier'],
  rapports:           ['admin'],
  logs:               ['admin', 'gestionnaire'],
  caisse:             ['admin', 'gestionnaire', 'caissier'],
  // Cartes à code-barres des clients : générer, imprimer, remplacer (services/cartes.js)
  cartes:             ['admin', 'gestionnaire'],
  // Membres de la famille et leurs cartes
  membres:            ['admin'],

  // ── Actions précises ────────────────────────────────────────────────────────
  // Valider une dépense
  'depenses.valider':         ['admin'],
  // Modifier / supprimer une dépense non validée saisie par un autre utilisateur
  // (sans ce droit, on ne peut toucher qu'à ses propres dépenses non validées)
  'depenses.modifier_toutes': ['admin'],
  // Annuler une vente (bouton « Annuler » de la liste des ventes)
  'ventes.annuler':           ['admin'],
  // Formulaire + suppression des commandes
  'commandes.gerer':          ['admin', 'gestionnaire'],
  // Formulaire, suppression et « Effectuer vente » des tickets
  'tickets.gerer':            ['admin', 'gestionnaire'],
  // Clôture de caisse : clôturer ses journées et remettre l'argent (destinataires : config/caisse.js)
  'caisse.cloturer':          ['gestionnaire', 'caissier'],
  // Recevoir (ou refuser) les remises d'argent
  'caisse.recevoir':          ['admin', 'gestionnaire'],
  // Alerte de stock critique (matériel + matière) affichée à la connexion
  'alerte_stock':             ['admin', 'gestionnaire'],
  // Stock d'eau réel : remettre les sachets d'un bon (scan à l'usine) et enregistrer les retours
  // (écran web /retrait ; admin ajouté le 2026-11-25 pour la supervision et le retour avant annulation d'une vente)
  'stock.scanner':            ['admin', 'gestionnaire', 'magasinier'],
  // Journée du revendeur : valider une demande (quantité + bonus → bon), la modifier ou l'annuler avant chargement
  'journees_revendeur.valider':  ['admin', 'gestionnaire'],
  // Journée du revendeur : valider le chargement au magasin (bon retiré en totalité, sans modifier les quantités)
  'journees_revendeur.charger':  ['gestionnaire', 'magasinier'],
  // Journée du revendeur : retour du soir (sachets ramenés, bonus, dette) — l'admin n'intervient pas
  'journees_revendeur.retour':   ['gestionnaire', 'magasinier'],
  // Journée du revendeur : clôture de secours à la place du revendeur (aucun téléphone disponible)
  'journees_revendeur.secours':  ['admin', 'gestionnaire'],
  // Journée du revendeur : saisir la demande à sa place (téléphone en panne)
  'journees_revendeur.demande':  ['gestionnaire', 'magasinier'],
  // Liste des bons non soldés : sachets payés pas encore retirés, par bon et par client (/bons/index)
  'stock.bons':               ['admin', 'gestionnaire', 'magasinier'],
  // Saisir un comptage physique (l'écart devient un ajustement du stock) — décidé le 2026-11-25 : admin + gestionnaire
  'stock.inventaire':         ['admin', 'gestionnaire'],
  // Saisir des sachets perdus ou abîmés
  'stock.perte':              ['admin', 'gestionnaire'],
  // Annuler une perte saisie par erreur (mouvement inverse, la perte reste visible « annulée »)
  'stock.perte.annuler':      ['admin']
};
