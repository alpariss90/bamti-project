module.exports = (sequelize, DataTypes) => {
  const Commande = sequelize.define('Commande', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
   
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1
    },
    prix_unitaire: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 350
    },
    statut: {
      type: DataTypes.ENUM('en attente', 'livrée', 'annulée'),
      allowNull: false,
      defaultValue: 'en attente'
    },
     date_commande: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW
    },
    id_client: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    // Téléphone au moment de la commande : saisi pour le client Anonyme,
    // copié depuis la fiche client pour les autres
    telephone: {
      type: DataTypes.STRING(20),
      allowNull: true
    },
    // Saisis à la validation (livraison) de la commande
    livreur: {
      type: DataTypes.STRING(100),
      allowNull: true
    },
    observation_livraison: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    // Prise en charge par un revendeur (commandes livrées par les revendeurs, F1) : il la livre avec ses propres
    // sachets ; la quantité est réservée dans son reste à vendre. Vide = libre.
    id_revendeur_prise: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_prise: {
      type: DataTypes.DATE,
      allowNull: true
    },
    // Quantité réservée au moment de la prise en charge (reste du bon de la commande)
    quantite_prise: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Vente du revendeur (reçue du téléphone, ventes_tmp) qui a livré la commande (fonctionnalité 2)
    id_vente_tmp: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Qui a fait quoi (rapport journalier d'un utilisateur, F1, 2026-12-28). Vides pour les commandes d'avant.
    // La validation est tracée par la vente qu'elle crée (ventes.user).
    id_user_creation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    id_user_modification: {   // dernière modification
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_modification: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_annulation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_annulation: {
      type: DataTypes.DATE,
      allowNull: true
    }
  }, {
    tableName: 'commandes',
    timestamps: true
  });

  return Commande;
};
