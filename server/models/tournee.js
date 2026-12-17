// Tournée de livraison (Étape 3, fonctionnalité 1) : feuille imprimée qui regroupe des bons de commandes ou de
// réservations ; le livreur part avec, et revient avec ce qui n'a pas été livré. Règles : services/tournees.js.
// Vie : préparée (feuille imprimée, rien ne bouge) → partie (chargement : chaque bon est retiré) → rentrée
// (retour : ce qui revient rentre en stock) ; annulée seulement tant qu'elle est préparée.
module.exports = (sequelize, DataTypes) => {
  const Tournee = sequelize.define('Tournee', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    // QR de la feuille : 10 chiffres, comme les bons, et unique parmi les bons ET les tournées
    code: { type: DataTypes.STRING(10), allowNull: false, unique: true },
    type: { type: DataTypes.ENUM('commande', 'reservation'), allowNull: false },
    date_tournee: { type: DataTypes.DATEONLY, allowNull: false },
    // Saisi à l'impression (imprimé sur la feuille), modifiable jusqu'au départ
    livreur: { type: DataTypes.STRING(100), allowNull: false },
    // Véhicule (saisi à l'impression de la feuille, imprimé dessus) — Étape 3, fonctionnalité 3
    immatriculation: { type: DataTypes.STRING(30), allowNull: true },
    statut: {
      type: DataTypes.ENUM('preparee', 'partie', 'rentree', 'annulee'),
      allowNull: false,
      defaultValue: 'preparee',
    },
    id_user_creation: { type: DataTypes.INTEGER, allowNull: true },
    // Départ (chargement) : qui, quand, numéro de l'opération (un double envoi ne charge pas deux fois)
    id_user_depart: { type: DataTypes.INTEGER, allowNull: true },
    date_depart: { type: DataTypes.DATE, allowNull: true },
    uuid_depart: { type: DataTypes.STRING(36), allowNull: true, unique: true },
    // Retour : qui, quand, numéro de l'opération, commentaire
    id_user_retour: { type: DataTypes.INTEGER, allowNull: true },
    date_retour: { type: DataTypes.DATE, allowNull: true },
    uuid_retour: { type: DataTypes.STRING(36), allowNull: true, unique: true },
    commentaire_retour: { type: DataTypes.STRING(500), allowNull: true },
    // Annulation (préparée seulement)
    id_user_annulation: { type: DataTypes.INTEGER, allowNull: true },
    motif_annulation: { type: DataTypes.STRING(255), allowNull: true },
  }, {
    tableName: 'tournees',
    timestamps: true,
  });
  return Tournee;
};
