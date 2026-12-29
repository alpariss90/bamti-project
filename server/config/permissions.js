// Table des droits : pour chaque permission, les profils qui l'ont.
// Les routes l'utilisent via autorise('permission') (middleware/autorise.js)
// et les vues via peut('permission') pour afficher ou cacher menus et boutons.
//
// Pour donner ou retirer un droit, modifier la liste de profils ici : rien d'autre à changer.

module.exports = {
  // ── Accès aux modules (routes montées dans app.js) ───────────────────────────
  // 'accueil' est vérifié sur toutes les pages web (app.use('/') s'applique à toutes les URL)
  accueil:            ['admin', 'gestionnaire', 'caissier', 'visualisation', 'magasinier', 'usine'],
  // Tableau de bord : réservé au profil visualisation (le patron, au-dessus de l'admin) — décision du 2026-12-10
  dashboard:          ['visualisation'],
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
  // Magasinier : matières et matériel seulement (les sachets d'eau sont au profil « usine », décision du 2026-11-26)
  mvt_matieres:       ['admin', 'gestionnaire', 'magasinier'],
  materiel:           ['admin', 'gestionnaire', 'magasinier'],
  facture:            ['admin', 'gestionnaire', 'caissier'],
  // Sachets d'eau : voir la page Production et les statistiques (l'admin et le gestionnaire suivent)
  stock_sachet:       ['admin', 'gestionnaire', 'usine'],
  tickets:            ['admin', 'gestionnaire', 'caissier'],
  revendeurs:         ['admin', 'gestionnaire'],
  // Revendeurs : valider à la main les anciennes données (ventes envoyées avant la journée du revendeur)
  'revendeurs.rattrapage':       ['admin'],
  // Revendeurs : vérifier les anomalies de retour et les clôtures de secours (page « À vérifier »)
  'revendeurs.verifier':         ['admin'],
  // Journée du revendeur (page « Revendeurs du jour », /journees-revendeur) : consulter
  journees_revendeur: ['admin', 'gestionnaire', 'usine'],
  // Services de l'usine (page /services-usine, 2026-12-12) : ouvrir le service d'une personne du profil usine,
  // confirmer sa fermeture après « Terminer mon service » sur la tablette, historique
  services_usine:     ['admin', 'gestionnaire'],
  mdp:                ['admin', 'gestionnaire', 'caissier', 'visualisation', 'usine'],
  backup:             ['admin', 'gestionnaire'],
  reservations:       ['admin', 'gestionnaire', 'caissier'],
  rapports:           ['admin'],
  // Rapport journalier d'un utilisateur (2026-12-28) : une date + une personne → tout ce qu'elle a fait ce jour-là
  'rapports.utilisateur': ['admin'],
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
  // Filtre des ventes (/ventes/filtre) : voir les ventes de tous les utilisateurs.
  // Sans ce droit (caissier), on ne voit que ses propres ventes (demande du 2026-12-09)
  'ventes.filtre_tous':       ['admin', 'gestionnaire'],
  // Formulaire + suppression des commandes
  'commandes.gerer':          ['admin', 'gestionnaire'],
  // Valider la livraison d'une commande (bouton « Valider ») : pas le caissier (demande du 2026-12-09)
  'commandes.valider':        ['admin', 'gestionnaire'],
  // Créer une feuille de tournée de COMMANDES, avec le bonus de chaque ligne (bonus clients F4, 2026-12-17) :
  // plus le caissier (il garde l'impression et la réimpression des feuilles déjà créées)
  'tournees.creer_commande':  ['admin', 'gestionnaire'],
  // Suivi des bonus clients (F6, 2026-12-17) : qui a offert quoi — le patron seulement
  'bonus.suivi':              ['admin'],
  // Annuler une feuille de tournée de réservations pas encore partie (Étape 3, fonctionnalité 4)
  'tournees.annuler':         ['admin', 'gestionnaire'],
  // Suivi des tournées (Étape 3, fonctionnalité 7) ; départ / retour sur le web en secours (tablette en panne)
  'tournees.suivi':           ['admin', 'gestionnaire', 'usine'],
  'tournees.secours':         ['usine', 'gestionnaire'],
  // Lire une carte à la caisse (Étape 4, fonctionnalité 2) : voir le solde d'un client, le reste d'un membre
  'cartes.lire':              ['admin', 'gestionnaire', 'caissier'],
  // Doter un membre de la famille à la caisse (Étape 4 F4) : comme le caissier, l'admin et le gestionnaire
  'cartes.doter':             ['admin', 'gestionnaire', 'caissier'],
  // Annuler un bon de carte pas encore remis à l'usine (Étape 4 F4)
  // Charger une carte client (vente payée + crédit en sachets, Étape 4 F7)
  // Envois refusés de l'application revendeur : voir, forcer, rejeter (correction G1, fonctionnalité 2)
  'revendeurs.envois':        ['admin', 'gestionnaire'],
  'cartes.charger':           ['admin', 'gestionnaire', 'caissier'],
  // Retirer avec une carte client (débit + bon d'enlèvement, Étape 4 F8)
  'cartes.retirer':           ['admin', 'gestionnaire', 'caissier'],
  // Annuler un chargement de carte client (vente annulée, argent rendu, Étape 4 F9) : admin seul, comme une vente
  'cartes.annuler_chargement': ['admin'],
  'cartes.annuler':           ['admin', 'gestionnaire'],
  // Accorder ou annuler une exception (quantité en plus) à un membre de la famille (Étape 4 F5) : admin seul
  'cartes.exception':         ['admin'],
  // Formulaire, suppression et « Effectuer vente » des tickets
  'tickets.gerer':            ['admin', 'gestionnaire'],
  // Clôture de caisse : clôturer ses journées et remettre l'argent (destinataires : config/caisse.js)
  'caisse.cloturer':          ['gestionnaire', 'caissier'],
  // Recevoir (ou refuser) les remises d'argent
  'caisse.recevoir':          ['admin', 'gestionnaire'],
  // Alerte de stock critique (matériel + matière) affichée à la connexion
  'alerte_stock':             ['admin', 'gestionnaire'],
  // ── Sachets d'eau : profil « usine » (décision du patron, 2026-11-26) ──────────
  // L'usine fait la production, les sorties, les pertes et l'inventaire ; le gestionnaire peut saisir en secours
  // (production, pertes, inventaire) ; l'admin et le gestionnaire suivent (consultation) ; seule l'usine fait sortir
  // ou rentrer des sachets (retrait des bons, chargement et retour du soir des revendeurs).
  // Enregistrer une production
  'stock_sachet.produire':    ['gestionnaire', 'usine'],
  // Application de scan (Étape 2) : se connecter, consulter un bon scanné, voir ses opérations du jour
  'scan.consulter':           ['gestionnaire', 'usine'],
  // Stock d'eau réel : remettre les sachets d'un bon et enregistrer les retours (écran web /retrait, application de scan) — usine seule
  'stock.scanner':            ['usine'],
  // Journée du revendeur : valider une demande (quantité + bonus → bon), la modifier ou l'annuler avant chargement
  'journees_revendeur.valider':  ['admin', 'gestionnaire'],
  // Journée du revendeur : valider le chargement au magasin (bon retiré en totalité, sans modifier les quantités)
  'journees_revendeur.charger':  ['usine'],
  // Journée du revendeur : retour du soir (sachets ramenés, bonus, dette) — usine seule
  'journees_revendeur.retour':   ['usine'],
  // Journée du revendeur : clôture de secours à la place du revendeur (aucun téléphone disponible)
  'journees_revendeur.secours':  ['admin', 'gestionnaire'],
  // Journée du revendeur : saisir la demande à sa place (téléphone en panne)
  'journees_revendeur.demande':  ['gestionnaire', 'usine'],
  // Liste des bons non soldés : sachets payés pas encore retirés, par bon et par client (/bons/index)
  'stock.bons':               ['admin', 'gestionnaire', 'usine'],
  // Inventaire : voir l'historique des comptages
  'stock.inventaires':        ['admin', 'gestionnaire', 'usine'],
  // Inventaire : saisir un comptage physique (l'écart devient un ajustement du stock)
  'stock.inventaire':         ['gestionnaire', 'usine'],
  // Pertes et casse : voir l'historique
  'stock.pertes':             ['admin', 'gestionnaire', 'usine'],
  // Pertes et casse : saisir des sachets perdus ou abîmés
  'stock.perte':              ['gestionnaire', 'usine'],
  // Annuler une perte saisie par erreur (mouvement inverse, la perte reste visible « annulée »)
  'stock.perte.annuler':      ['admin'],
  // ── Sorties chauffeur (2026-12-25) : un chauffeur part vendre en ville, sans application ──
  // Voir la page « Sorties chauffeur » (/sorties-chauffeur/index)
  'sorties':                  ['admin'],
  // Autoriser une sortie (quantité, chauffeur, immatriculation → bon), la modifier ou l'annuler avant le chargement
  'sorties.gerer':            ['admin'],
  // Voir les sorties autorisées du jour et imprimer (réimprimer) leur bon : le chauffeur le prend à la caisse
  'sorties.imprimer':         ['admin', 'caissier'],
  // Charger une sortie à l'usine (toute la quantité) et enregistrer son retour (sachets ramenés) : usine seule
  'sorties.charger':          ['usine'],
  'sorties.retour':           ['usine'],
  // Répartir une sortie rentrée : les ventes par client (le chauffeur raconte), paiements dans la caisse de celui qui saisit
  'sorties.repartir':         ['admin', 'gestionnaire'],
  // Historique des sorties (F8) : chargé, ramené, vendu, bonus, manque ; total des manques par chauffeur
  'sorties.historique':       ['admin', 'gestionnaire']
};
