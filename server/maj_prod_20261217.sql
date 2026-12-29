-- ════════════════════════════════════════════════════════════════════════════
-- Mise à jour de la base de PRODUCTION (bamti_new, anciennement bamti_online) — préparé le 2026-12-17
-- UN SEUL FICHIER : points d à z4 du « DÉPLOIEMENT GLOBAL » de commandes.txt (a, b, c déjà en production).
--   d à u : revendeur (uuid, journée, commandes, envois refusés), cartes, stock réel, tournées, tickets, usine ;
--   v à y : bonus clients (ventes, tickets, tournées de commandes, suivi) ;
--   z : sauvegarde de la base jointe au rapport journalier (.env : SAUVEGARDE_ACTIF=true) ;
--   z1, z2 : sorties chauffeur (ajoutés le 2026-12-28 ; préparés le 2026-12-25) ;
--   z3 : auteur des commandes et des dépenses (rapport journalier d'un utilisateur, 2026-12-28) ;
--   z4 : historique du gain par sachet des revendeurs (2026-12-29).
-- D'après « node scripts/verifierBase.js » sur le VPS le 2026-12-17 : 11 tables, 24 colonnes, 4 listes de valeurs.
-- Remplace maj_prod_20261212.sql et maj_prod_bonus_20261217.sql (fusionnés ici).
-- ════════════════════════════════════════════════════════════════════════════
--
-- AVANT :
--   1. Les revendeurs ont tous appuyé sur « Synchroniser » avec l'ANCIENNE application (plus rien en attente).
--   2. Sauvegarde :  mysqldump -u UTILISATEUR -p bamti_new > sauvegarde_avant_maj_20261217.sql
--      (garder le fichier hors du serveur)
--   3. NE PAS redémarrer l'application avant la fin de ce script.
--
-- EXÉCUTION (depuis le dossier qui contient ce fichier) :
--   mysql -u UTILISATEUR -p --default-character-set=utf8mb4 bamti_new < maj_prod_20261217.sql
--   Le script s'arrête à la première erreur : NE PAS le relancer en entier, noter le message et le point
--   (d, e, f… z, z1, z2, z3, z4) où il s'est arrêté (les points d'avant sont passés).
--
-- APRÈS :
--   node scripts/verifierBase.js  → doit répondre « Tout est en place »
--   (l'avertissement sur le fuseau MySQL UTC+0 est normal en production : db.js SANS timezone).
--   Puis vérifier config/stock.js (bonsActifs) et config/usine.js (servicesActifs), déployer le code, npm install,
--   redémarrer, et installer la nouvelle « BAMTI Usine » sur toutes les tablettes LE MÊME JOUR
--   (voir commandes.txt, points 4 et suivants, et les sections « Bonus clients : mise en service » et
--   « Sorties chauffeur : mise en service »).
--
-- Tout est AJOUT (nouvelles tables, colonnes vides ou à 0 par défaut, listes de valeurs élargies) : l'ancien code
-- continue de fonctionner sur la base mise à jour.
-- ════════════════════════════════════════════════════════════════════════════

SET NAMES utf8mb4;


-- ── d. Application revendeur : identifiant unique (uuid) — ÉTAPES 1 et 2 ──
ALTER TABLE `clients_tmp`
  ADD COLUMN `uuid` char(36) DEFAULT NULL AFTER `id`,
  ADD UNIQUE KEY `uq_clients_tmp_uuid` (`uuid`);

ALTER TABLE `ventes_tmp`
  ADD COLUMN `uuid` char(36) DEFAULT NULL AFTER `id`,
  ADD COLUMN `id_vente_officielle` int(11) DEFAULT NULL AFTER `is_sync`,
  ADD UNIQUE KEY `uq_ventes_tmp_uuid` (`uuid`),
  ADD KEY `idx_ventes_tmp_officielle` (`id_vente_officielle`);

ALTER TABLE `paiements_tmp`
  ADD COLUMN `uuid` char(36) DEFAULT NULL AFTER `id`,
  ADD UNIQUE KEY `uq_paiements_tmp_uuid` (`uuid`);

ALTER TABLE `ventes`
  ADD COLUMN `uuid` char(36) DEFAULT NULL AFTER `id`,
  ADD UNIQUE KEY `uq_ventes_uuid` (`uuid`);

ALTER TABLE `paiements`
  ADD COLUMN `uuid` char(36) DEFAULT NULL AFTER `id`,
  ADD UNIQUE KEY `uq_paiements_uuid` (`uuid`);

UPDATE `clients_tmp`   SET `uuid` = UUID() WHERE `uuid` IS NULL;
UPDATE `ventes_tmp`    SET `uuid` = UUID() WHERE `uuid` IS NULL;
UPDATE `paiements_tmp` SET `uuid` = UUID() WHERE `uuid` IS NULL;


-- ── e. Cartes à code-barres (membres de la famille, cartes) ──
CREATE TABLE IF NOT EXISTS `membres_famille` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `nom` varchar(100) NOT NULL,
  `prenom` varchar(100) DEFAULT NULL,
  `telephone` varchar(30) DEFAULT NULL,
  `actif` tinyint(1) NOT NULL DEFAULT 1,
  `plafond_jour` int(11) DEFAULT NULL,
  `plafond_mois` int(11) DEFAULT NULL,
  `plafond_annee` int(11) DEFAULT NULL,             -- renommée plafond_semaine au point n
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_membres_nom` (`nom`, `prenom`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `cartes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `numero` char(12) NOT NULL,
  `type` enum('client','famille') NOT NULL,
  `id_client` int(11) DEFAULT NULL,
  `id_membre` int(11) DEFAULT NULL,
  `solde_sachets` int(11) NOT NULL DEFAULT 0,
  `actif` tinyint(1) NOT NULL DEFAULT 1,
  `remplacee_par` int(11) DEFAULT NULL,
  `motif_desactivation` varchar(255) DEFAULT NULL,
  `date_desactivation` datetime DEFAULT NULL,
  `id_user` int(11) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cartes_numero` (`numero`),
  KEY `idx_cartes_client` (`id_client`, `actif`),
  KEY `idx_cartes_membre` (`id_membre`, `actif`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ── f. Stock réel : annulation d'une perte par l'admin ──
ALTER TABLE `mouvements_stock`
  ADD COLUMN `id_mouvement_annule` int(11) DEFAULT NULL AFTER `id_inventaire`,
  ADD UNIQUE KEY `uq_mouvement_annule` (`id_mouvement_annule`);


-- ── g. Étape 1 bis : la journée du revendeur ──
ALTER TABLE `bons_enlevement`
  MODIFY `origine_type` enum('vente','commande','reservation','ticket','carte_famille','carte_prepaye','revendeur') NOT NULL,
  MODIFY `statut` enum('ouvert','partiel','solde','annule','cloture') NOT NULL DEFAULT 'ouvert';

CREATE TABLE IF NOT EXISTS `journees_revendeur` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_user` int(11) NOT NULL,
  `date_journee` date NOT NULL,
  `statut` enum('ouverte','cloturee','controlee') NOT NULL DEFAULT 'ouverte',
  `cloture_par` enum('revendeur','gestionnaire') DEFAULT NULL,
  `id_user_cloture` int(11) DEFAULT NULL,
  `date_cloture` datetime DEFAULT NULL,
  `commentaire_cloture` varchar(500) DEFAULT NULL,
  `id_caisse_journee` int(11) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_journee_revendeur` (`id_user`, `date_journee`),
  KEY `idx_journee_statut` (`statut`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `chargements_revendeur` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `uuid` char(36) DEFAULT NULL,
  `id_journee` int(11) NOT NULL,
  `quantite_demandee` int(11) NOT NULL,
  `quantite` int(11) DEFAULT NULL,
  `bonus` int(11) NOT NULL DEFAULT 0,
  `statut` enum('demandee','validee','chargee','annulee') NOT NULL DEFAULT 'demandee',
  `id_bon` int(11) DEFAULT NULL,
  `source_demande` enum('mobile','web') NOT NULL DEFAULT 'mobile',
  `id_user_demande` int(11) NOT NULL,
  `id_user_validation` int(11) DEFAULT NULL,
  `date_validation` datetime DEFAULT NULL,
  `id_user_chargement` int(11) DEFAULT NULL,
  `date_chargement` datetime DEFAULT NULL,
  `id_user_annulation` int(11) DEFAULT NULL,
  `motif_annulation` varchar(255) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chargement_uuid` (`uuid`),
  KEY `idx_chargement_journee` (`id_journee`),
  KEY `idx_chargement_statut` (`statut`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `retours_revendeur` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_journee` int(11) NOT NULL,
  `charge` int(11) NOT NULL,
  `bonus_charge` int(11) NOT NULL,
  `vendu` int(11) NOT NULL,
  `ramene` int(11) NOT NULL,
  `bonus_ramene` int(11) NOT NULL,
  `bonus_correct` tinyint(1) NOT NULL,
  `manque_bonus` int(11) NOT NULL DEFAULT 0,
  `manque_sachets` int(11) NOT NULL DEFAULT 0,
  `surplus` int(11) NOT NULL DEFAULT 0,
  `dette` int(11) NOT NULL DEFAULT 0,
  `anomalie` tinyint(1) NOT NULL DEFAULT 0,
  `commentaire` varchar(500) DEFAULT NULL,
  `id_user` int(11) NOT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_retour_journee` (`id_journee`),
  KEY `idx_retour_dette` (`dette`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ── h. Étape 1 bis F9 : vérifications par l'admin ──
ALTER TABLE `retours_revendeur`
  ADD COLUMN `anomalie_verifiee_par` int(11) DEFAULT NULL AFTER `anomalie`,
  ADD COLUMN `anomalie_verifiee_le` datetime DEFAULT NULL AFTER `anomalie_verifiee_par`,
  ADD COLUMN `anomalie_commentaire` varchar(500) DEFAULT NULL AFTER `anomalie_verifiee_le`;

ALTER TABLE `journees_revendeur`
  ADD COLUMN `secours_verifie_par` int(11) DEFAULT NULL AFTER `commentaire_cloture`,
  ADD COLUMN `secours_verifie_le` datetime DEFAULT NULL AFTER `secours_verifie_par`,
  ADD COLUMN `secours_commentaire` varchar(500) DEFAULT NULL AFTER `secours_verifie_le`;


-- ── h2. Nouveau profil « usine » ──
ALTER TABLE `users`
  MODIFY `profil` enum('admin','visualisation','caissier','magasinier','revendeur','gestionnaire','usine') NOT NULL DEFAULT 'admin';


-- ── i. Production depuis l'application de scan ──
ALTER TABLE `stock_sachet_entrees`
  ADD COLUMN `uuid` varchar(36) NULL DEFAULT NULL,
  ADD COLUMN `id_user` int(11) NULL DEFAULT NULL,
  ADD UNIQUE KEY `uq_stock_sachet_entrees_uuid` (`uuid`);


-- ── j. Anomalies de l'application à vérifier ──
ALTER TABLE `mouvements_stock`
  ADD COLUMN `anomalie_verifiee_par` int(11) NULL DEFAULT NULL,
  ADD COLUMN `anomalie_verifiee_le` datetime NULL DEFAULT NULL,
  ADD COLUMN `anomalie_commentaire` varchar(500) NULL DEFAULT NULL;


-- ── k. Tournées de livraison ──
CREATE TABLE IF NOT EXISTS `tournees` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `code` varchar(10) NOT NULL,
  `type` enum('commande','reservation') NOT NULL,
  `date_tournee` date NOT NULL,
  `livreur` varchar(100) NOT NULL,
  `statut` enum('preparee','partie','rentree','annulee') NOT NULL DEFAULT 'preparee',
  `id_user_creation` int(11) DEFAULT NULL,
  `id_user_depart` int(11) DEFAULT NULL,
  `date_depart` datetime DEFAULT NULL,
  `uuid_depart` varchar(36) DEFAULT NULL,
  `id_user_retour` int(11) DEFAULT NULL,
  `date_retour` datetime DEFAULT NULL,
  `uuid_retour` varchar(36) DEFAULT NULL,
  `commentaire_retour` varchar(500) DEFAULT NULL,
  `id_user_annulation` int(11) DEFAULT NULL,
  `motif_annulation` varchar(255) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tournee_code` (`code`),
  UNIQUE KEY `uq_tournee_uuid_depart` (`uuid_depart`),
  UNIQUE KEY `uq_tournee_uuid_retour` (`uuid_retour`),
  KEY `idx_tournee_statut` (`statut`),
  KEY `idx_tournee_date` (`date_tournee`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `tournee_lignes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_tournee` int(11) NOT NULL,
  `id_bon` int(11) NOT NULL,
  `quantite_prevue` int(11) NOT NULL,
  `quantite_chargee` int(11) DEFAULT NULL,
  `quantite_ramenee` int(11) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tournee_ligne_bon` (`id_tournee`, `id_bon`),
  KEY `idx_tournee_ligne_bon` (`id_bon`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ── l. Immatriculation du véhicule de la tournée ──
ALTER TABLE `tournees`
  ADD COLUMN `immatriculation` varchar(30) DEFAULT NULL AFTER `livreur`;


-- ── m. Tickets et bons d'enlèvement ──
ALTER TABLE `tickets`
  ADD COLUMN `date_remise_bon` datetime DEFAULT NULL AFTER `date_livraison`,
  ADD COLUMN `id_user_remise` int(11) DEFAULT NULL AFTER `date_remise_bon`;


-- ── n. Le compte des cartes ──
CREATE TABLE IF NOT EXISTS `carte_mouvements` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_carte` int(11) NOT NULL,
  `type` enum('chargement','retrait','dotation','exception','transfert_sortant','transfert_entrant','annulation') NOT NULL,
  `quantite` int(11) NOT NULL,
  `effet_solde` int(11) NOT NULL DEFAULT 0,
  `id_vente` int(11) DEFAULT NULL,
  `id_bon` int(11) DEFAULT NULL,
  `id_mouvement_annule` int(11) DEFAULT NULL,
  `motif` varchar(255) DEFAULT NULL,
  `id_user` int(11) DEFAULT NULL,
  `date_operation` datetime NOT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_carte_mouvement_annule` (`id_mouvement_annule`),
  KEY `idx_carte_mouvement_carte` (`id_carte`, `date_operation`),
  KEY `idx_carte_mouvement_bon` (`id_bon`),
  KEY `idx_carte_mouvement_vente` (`id_vente`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE `membres_famille`
  CHANGE COLUMN `plafond_annee` `plafond_semaine` int(11) DEFAULT NULL;


-- ── o. Plafonds de la famille : dernière modification ──
ALTER TABLE `membres_famille`
  ADD COLUMN `plafonds_modifies_le` datetime DEFAULT NULL,
  ADD COLUMN `plafonds_modifies_par` int(11) DEFAULT NULL;


-- ── p. Chargement de la carte client (vente « carte ») ──
ALTER TABLE `ventes` MODIFY COLUMN `type_vente` enum('livrer','usine','carte') NOT NULL;
ALTER TABLE `ventes_annuler` MODIFY COLUMN `type_vente` enum('livrer','usine','carte') NOT NULL;


-- ── q. Commandes livrées par les revendeurs : prise en charge ──
ALTER TABLE `commandes`
  ADD COLUMN `id_revendeur_prise` int(11) DEFAULT NULL,
  ADD COLUMN `date_prise` datetime DEFAULT NULL,
  ADD COLUMN `quantite_prise` int(11) DEFAULT NULL,
  ADD KEY `idx_commande_revendeur_prise` (`id_revendeur_prise`);

CREATE TABLE IF NOT EXISTS `commande_prises` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_commande` int(11) NOT NULL,
  `id_revendeur` int(11) NOT NULL,
  `action` enum('prise','renoncee','liberee','livree') NOT NULL,
  `quantite` int(11) DEFAULT NULL,
  `motif` varchar(255) DEFAULT NULL,
  `id_user` int(11) DEFAULT NULL,
  `date_action` datetime NOT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_commande_prise_commande` (`id_commande`),
  KEY `idx_commande_prise_revendeur` (`id_revendeur`, `date_action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ── r. Commandes livrées par les revendeurs : livraison ──
ALTER TABLE `ventes_tmp`
  ADD COLUMN `id_commande` int(11) DEFAULT NULL,
  ADD KEY `idx_vente_tmp_commande` (`id_commande`);

ALTER TABLE `commandes`
  ADD COLUMN `id_vente_tmp` int(11) DEFAULT NULL;

ALTER TABLE `commande_prises`
  ADD COLUMN `anomalie` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN `anomalie_verifiee_par` int(11) DEFAULT NULL,
  ADD COLUMN `anomalie_verifiee_le` datetime DEFAULT NULL,
  ADD COLUMN `anomalie_commentaire` varchar(500) DEFAULT NULL;


-- ── s. Envois refusés (correction G1) ──
CREATE TABLE IF NOT EXISTS `envois_refuses` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `uuid` char(36) NOT NULL,
  `id_revendeur` int(11) NOT NULL,
  `type` enum('vente','versement') NOT NULL,
  `vente_uuid` char(36) DEFAULT NULL,
  `contenu` text NOT NULL,
  `motif` varchar(500) NOT NULL,
  `statut` enum('en_attente','acceptee','rejetee') NOT NULL DEFAULT 'en_attente',
  `nb_envois` int(11) NOT NULL DEFAULT 1,
  `premier_envoi` datetime NOT NULL,
  `dernier_envoi` datetime NOT NULL,
  `decide_par` int(11) DEFAULT NULL,
  `decide_le` datetime DEFAULT NULL,
  `motif_decision` varchar(255) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_envoi_refuse_uuid` (`uuid`),
  KEY `idx_envoi_refuse_statut` (`statut`, `id_revendeur`),
  KEY `idx_envoi_refuse_vente` (`vente_uuid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ── t. Envois refusés : vérification par l'admin ──
ALTER TABLE `envois_refuses`
  ADD COLUMN `verifie_par` int(11) DEFAULT NULL,
  ADD COLUMN `verifie_le` datetime DEFAULT NULL,
  ADD COLUMN `verifie_commentaire` varchar(500) DEFAULT NULL;


-- ── u. Services de l'usine ──
CREATE TABLE IF NOT EXISTS `services_usine` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `id_user` int(11) NOT NULL,
  `statut` enum('ouvert','fin_demandee','ferme') NOT NULL DEFAULT 'ouvert',
  `ouvert_le` datetime NOT NULL,
  `id_user_ouverture` int(11) NOT NULL,
  `stock_debut` int(11) DEFAULT NULL,
  `fin_demandee_le` datetime DEFAULT NULL,
  `nb_annulations_fin` int(11) NOT NULL DEFAULT 0,
  `ferme_le` datetime DEFAULT NULL,
  `id_user_fermeture` int(11) DEFAULT NULL,
  `stock_fin` int(11) DEFAULT NULL,
  `commentaire` varchar(255) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_service_usine_personne` (`id_user`, `statut`),
  KEY `idx_service_usine_ouvert` (`ouvert_le`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;



-- ── v. Bonus clients, fonctionnalité 1 : ventes ──
-- Sachets offerts (à partir de 50 sachets, moins du dixième, jamais pour « Anonyme ») ; le client paie la quantité.
ALTER TABLE `ventes`
  ADD COLUMN `bonus` int(11) NOT NULL DEFAULT 0 AFTER `quantite`;
ALTER TABLE `ventes_annuler`
  ADD COLUMN `bonus` int(11) NOT NULL DEFAULT 0 AFTER `quantite`;


-- ── w. Bonus clients, fonctionnalité 3 : tickets ──
-- Le ticket garde son bonus ; le bon d'enlèvement aussi (quantité due = quantité + bonus).
ALTER TABLE `tickets`
  ADD COLUMN `bonus` int(11) NOT NULL DEFAULT 0 AFTER `quantite`;
ALTER TABLE `bons_enlevement`
  ADD COLUMN `bonus` int(11) NOT NULL DEFAULT 0 AFTER `quantite_due`;


-- ── x. Bonus clients, fonctionnalité 4 : tournées de commandes ──
-- Bonus de chaque ligne de la feuille de tournée (saisi par l'admin ou le gestionnaire à la création).
ALTER TABLE `tournee_lignes`
  ADD COLUMN `bonus` int(11) NOT NULL DEFAULT 0 AFTER `quantite_prevue`;


-- ── y. Bonus clients, fonctionnalité 6 : suivi des bonus ──
-- D'où vient le bonus d'une vente (pour le compter une fois) et qui a créé le ticket (qui a décidé son bonus).
ALTER TABLE `ventes`
  ADD COLUMN `bonus_origine` enum('vente','carte','ticket','commande') DEFAULT NULL AFTER `bonus`;
ALTER TABLE `tickets`
  ADD COLUMN `id_user` int(11) DEFAULT NULL AFTER `id_user_remise`;


-- ── z. Sauvegarde de la base jointe au rapport journalier ──
-- Note, pour chaque rapport, la sauvegarde jointe (fichier, taille) ou son problème.
ALTER TABLE `rapports_envoyes`
  ADD COLUMN `sauvegarde_fichier` varchar(255) DEFAULT NULL AFTER `envoye_le`,
  ADD COLUMN `sauvegarde_taille` int(11) DEFAULT NULL AFTER `sauvegarde_fichier`,
  ADD COLUMN `sauvegarde_erreur` varchar(500) DEFAULT NULL AFTER `sauvegarde_taille`;


-- ── z1. Sorties chauffeur, fonctionnalité 1 : base et règles ──
-- Un chauffeur part vendre en ville sans application : bon d'enlèvement d'origine « sortie », chargé en totalité par
-- l'usine, retour du ramené, répartition en ventes par client (sans bon). Le modèle Vente lit ventes.id_sortie :
-- ce point doit passer AVANT de déployer le code, sinon toutes les pages des ventes échouent.
ALTER TABLE `bons_enlevement`
  MODIFY `origine_type` enum('vente','commande','reservation','ticket','carte_famille','carte_prepaye','revendeur','sortie') NOT NULL;

-- autorisee → chargee → rentree → repartie ; ou annulee (avant chargement)
CREATE TABLE IF NOT EXISTS `sorties_chauffeur` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `date_sortie` date NOT NULL,
  `chauffeur` varchar(100) NOT NULL,
  `immatriculation` varchar(30) NOT NULL,
  `quantite` int(11) NOT NULL,
  `statut` enum('autorisee','chargee','rentree','repartie','annulee') NOT NULL DEFAULT 'autorisee',
  `id_bon` int(11) DEFAULT NULL,
  `ramene` int(11) DEFAULT NULL,
  `commentaire_retour` varchar(500) DEFAULT NULL,
  `vendu` int(11) DEFAULT NULL,
  `bonus` int(11) DEFAULT NULL,
  `manque` int(11) DEFAULT NULL,
  `id_user` int(11) NOT NULL,
  `id_user_chargement` int(11) DEFAULT NULL,
  `date_chargement` datetime DEFAULT NULL,
  `id_user_retour` int(11) DEFAULT NULL,
  `date_retour` datetime DEFAULT NULL,
  `id_user_repartition` int(11) DEFAULT NULL,
  `date_repartition` datetime DEFAULT NULL,
  `id_user_annulation` int(11) DEFAULT NULL,
  `motif_annulation` varchar(255) DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sortie_date` (`date_sortie`),
  KEY `idx_sortie_statut` (`statut`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE `ventes`
  ADD COLUMN `id_sortie` int(11) DEFAULT NULL AFTER `bonus_origine`,
  ADD KEY `idx_vente_sortie` (`id_sortie`);
ALTER TABLE `ventes_annuler`
  ADD COLUMN `id_sortie` int(11) DEFAULT NULL;


-- ── z2. Sorties chauffeur, fonctionnalité 8 : bonus des sorties dans le suivi des bonus ──
-- Les ventes de la répartition d'une sortie portent bonus_origine = 'sortie' (élargit la liste créée au point y).
ALTER TABLE `ventes`
  MODIFY `bonus_origine` enum('vente','carte','ticket','commande','sortie') DEFAULT NULL;


-- ── z3. Rapport journalier d'un utilisateur, fonctionnalité 1 : auteur des commandes et des dépenses ──
-- Qui a créé / modifié / annulé une commande, qui a créé / modifié / validé une dépense. Les anciennes dépenses
-- retrouvent leur auteur par le login (createdBy / updatedBy) ; les anciennes commandes restent sans auteur.
ALTER TABLE `commandes`
  ADD COLUMN `id_user_creation` int(11) DEFAULT NULL,
  ADD COLUMN `id_user_modification` int(11) DEFAULT NULL,
  ADD COLUMN `date_modification` datetime DEFAULT NULL,
  ADD COLUMN `id_user_annulation` int(11) DEFAULT NULL,
  ADD COLUMN `date_annulation` datetime DEFAULT NULL,
  ADD KEY `idx_commande_creation` (`id_user_creation`);

ALTER TABLE `depenses`
  ADD COLUMN `id_user_creation` int(11) DEFAULT NULL,
  ADD COLUMN `id_user_modification` int(11) DEFAULT NULL,
  ADD COLUMN `id_user_validation` int(11) DEFAULT NULL,
  ADD COLUMN `date_validation` datetime DEFAULT NULL,
  ADD KEY `idx_depense_creation` (`id_user_creation`);

-- Anciennes dépenses : auteur retrouvé par le login enregistré (createdBy / updatedBy)
UPDATE `depenses` d JOIN `users` u ON u.login = d.createdBy
  SET d.id_user_creation = u.id WHERE d.id_user_creation IS NULL;
UPDATE `depenses` d JOIN `users` u ON u.login = d.updatedBy
  SET d.id_user_modification = u.id WHERE d.id_user_modification IS NULL AND d.updatedBy IS NOT NULL;


-- ── z4. Gain des revendeurs, fonctionnalité 2 : historique du gain par sachet ──
-- Une ligne par taux ; chaque revendeur reçoit son taux actuel « depuis le début » (le passé ne change pas).
CREATE TABLE `revendeur_taux_gain` (
  `id` int NOT NULL AUTO_INCREMENT,
  `id_revendeur` int NOT NULL,
  `taux` float NOT NULL,
  `date_debut` date NOT NULL,
  `id_user` int DEFAULT NULL,
  `createdAt` datetime NOT NULL,
  `updatedAt` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_taux_revendeur_jour` (`id_revendeur`, `date_debut`),
  CONSTRAINT `fk_taux_gain_revendeur` FOREIGN KEY (`id_revendeur`) REFERENCES `revendeurs` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `revendeur_taux_gain` (`id_revendeur`, `taux`, `date_debut`, `id_user`, `createdAt`, `updatedAt`)
SELECT r.id, r.gain_par_sachet, '2000-01-01', NULL, NOW(), NOW()
FROM `revendeurs` r
WHERE NOT EXISTS (SELECT 1 FROM `revendeur_taux_gain` h WHERE h.id_revendeur = r.id);


-- ── Contrôles (lecture seule) : point d, ÉTAPE 3 ──
-- Versements en attente alors que leur vente est déjà validée (resteront « en attente » : à traiter à la main) :
SELECT pt.id, pt.montant, pt.date, vt.id AS id_vente_tmp, vt.user, vt.date_vente
FROM `paiements_tmp` pt
JOIN `ventes_tmp` vt ON vt.id = pt.id_vente
WHERE pt.is_sync = 0 AND vt.is_sync = 1;

-- Ventes des revendeurs encore en attente de validation :
SELECT vt.user, vt.date_vente, COUNT(*) AS ventes_en_attente
FROM `ventes_tmp` vt
WHERE vt.is_sync = 0
GROUP BY vt.user, vt.date_vente
ORDER BY vt.date_vente;


-- ── Contrôles des bonus (lecture seule) ──
SHOW COLUMNS FROM `ventes` LIKE 'bonus%';
SHOW COLUMNS FROM `ventes_annuler` LIKE 'bonus';
SHOW COLUMNS FROM `tickets` LIKE 'bonus';
SHOW COLUMNS FROM `tickets` LIKE 'id_user';
SHOW COLUMNS FROM `bons_enlevement` LIKE 'bonus';
SHOW COLUMNS FROM `tournee_lignes` LIKE 'bonus';
SHOW COLUMNS FROM `rapports_envoyes` LIKE 'sauvegarde%';


-- ── Retour arrière des bonus, points v à y (NE PAS exécuter sauf décision) ──
-- ALTER TABLE `ventes` DROP COLUMN `bonus_origine`, DROP COLUMN `bonus`;
-- ALTER TABLE `ventes_annuler` DROP COLUMN `bonus`;
-- ALTER TABLE `tickets` DROP COLUMN `id_user`, DROP COLUMN `bonus`;
-- ALTER TABLE `bons_enlevement` DROP COLUMN `bonus`;
-- ALTER TABLE `tournee_lignes` DROP COLUMN `bonus`;


-- ── Retour arrière des sorties chauffeur, points z2 puis z1 (NE PAS exécuter sauf décision ;
--    seulement si aucune sortie n'a été créée et aucune vente n'a bonus_origine = 'sortie') ──
-- ALTER TABLE `ventes` MODIFY `bonus_origine` enum('vente','carte','ticket','commande') DEFAULT NULL;
-- ALTER TABLE `ventes_annuler` DROP COLUMN `id_sortie`;
-- ALTER TABLE `ventes` DROP KEY `idx_vente_sortie`, DROP COLUMN `id_sortie`;
-- DROP TABLE `sorties_chauffeur`;
-- ALTER TABLE `bons_enlevement` MODIFY `origine_type` enum('vente','commande','reservation','ticket','carte_famille','carte_prepaye','revendeur') NOT NULL;

-- ── Retour arrière du point z4 (NE PAS exécuter sauf décision ; la table peut rester) ──
-- DROP TABLE `revendeur_taux_gain`;

-- ── Retour arrière du point z3 (NE PAS exécuter sauf décision ; les colonnes peuvent rester) ──
-- ALTER TABLE `commandes` DROP KEY `idx_commande_creation`, DROP COLUMN `id_user_creation`, DROP COLUMN `id_user_modification`, DROP COLUMN `date_modification`, DROP COLUMN `id_user_annulation`, DROP COLUMN `date_annulation`;
-- ALTER TABLE `depenses` DROP KEY `idx_depense_creation`, DROP COLUMN `id_user_creation`, DROP COLUMN `id_user_modification`, DROP COLUMN `id_user_validation`, DROP COLUMN `date_validation`;
