// Constantes métier partagées

module.exports = {
  // Client « Anonyme » : regroupe tous les clients non réguliers.
  // Pour ses commandes, le téléphone est saisi sur la commande elle-même.
  ID_CLIENT_ANONYME: 1,

  // Prix unitaire d'un sachet vendu via un ticket (« Effectuer vente »)
  PRIX_UNITAIRE_TICKET: 350,

  // Prix d'un sachet pour la « valeur estimée » des statistiques de la famille (Étape 4 F6), à titre indicatif
  // (la famille ne paie pas : rien n'entre en caisse). Par défaut : le prix de vente d'un ticket.
  PRIX_SACHET_ESTIME: 350,

  // Mention imprimée en bas de tout ce qui est remis au client (reçus, bons, factures, relevés), décision du
  // 2026-12-17 ; affichée par views/partials/credit_logiciel.ejs et credit_logiciel_pages.ejs, et /js/recu-vente.js
  CREDIT_LOGICIEL: 'Logiciel développé par Al-Itqan Information System — Tél. 80 72 87 69'
};
