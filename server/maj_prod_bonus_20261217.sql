-- ════════════════════════════════════════════════════════════════════════════
-- Mise à jour de la base de PRODUCTION (bamti_online) — « Bonus clients », préparé le 2026-12-17
-- Contenu : points v, w, x, y du « DÉPLOIEMENT GLOBAL » de commandes.txt.
-- À passer APRÈS maj_prod_20261212.sql (points d à u), jamais avant.
-- ════════════════════════════════════════════════════════════════════════════
--
-- AVANT :
--   1. maj_prod_20261212.sql déjà passé (node scripts/verifierBase.js ne signale que des colonnes « bonus »).
--   2. Sauvegarde :  mysqldump -u UTILISATEUR -p bamti_online > sauvegarde_avant_bonus_20261217.sql
--      (garder le fichier hors du serveur)
--   3. NE PAS redémarrer l'application avant la fin de ce script.
--
-- EXÉCUTION (depuis le dossier qui contient ce fichier) :
--   mysql -u UTILISATEUR -p --default-character-set=utf8mb4 bamti_online < maj_prod_bonus_20261217.sql
--   Le script s'arrête à la première erreur : NE PAS le relancer en entier, noter le message et le point
--   (v, w, x, y) où il s'est arrêté (les points d'avant sont passés).
--   « Duplicate column name 'bonus' » : ce point est déjà passé, passer au suivant à la main.
--
-- APRÈS :
--   node scripts/verifierBase.js  → doit répondre « Tout est en place »
--   Puis déployer le code du serveur ET installer la nouvelle « BAMTI Usine » sur toutes les tablettes le même
--   jour (voir commandes.txt, section « Bonus clients : mise en service »).
--
-- RETOUR ARRIÈRE (seulement si le code des bonus est retiré) : les « DROP COLUMN » sont à la fin, en commentaire.
-- Les colonnes ajoutées ont toutes une valeur par défaut : l'ancien code continue de fonctionner avec elles.
-- ════════════════════════════════════════════════════════════════════════════

SET NAMES utf8mb4;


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


-- ── Contrôles (lecture seule) ──
SHOW COLUMNS FROM `ventes` LIKE 'bonus%';
SHOW COLUMNS FROM `ventes_annuler` LIKE 'bonus';
SHOW COLUMNS FROM `tickets` LIKE 'bonus';
SHOW COLUMNS FROM `tickets` LIKE 'id_user';
SHOW COLUMNS FROM `bons_enlevement` LIKE 'bonus';
SHOW COLUMNS FROM `tournee_lignes` LIKE 'bonus';


-- ── Retour arrière (NE PAS exécuter sauf décision) ──
-- ALTER TABLE `ventes` DROP COLUMN `bonus_origine`, DROP COLUMN `bonus`;
-- ALTER TABLE `ventes_annuler` DROP COLUMN `bonus`;
-- ALTER TABLE `tickets` DROP COLUMN `id_user`, DROP COLUMN `bonus`;
-- ALTER TABLE `bons_enlevement` DROP COLUMN `bonus`;
-- ALTER TABLE `tournee_lignes` DROP COLUMN `bonus`;
