// Chargement d'une journée revendeur : demandee → validee (bon créé) → chargee (bon retiré) ; ou annulee.
// Un seul par journée pour l'instant, la table en permet plusieurs. Règles : services/journeeRevendeur.js
module.exports = (sequelize, DataTypes) => {
  const ChargementRevendeur = sequelize.define('ChargementRevendeur', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    // Demande envoyée par le téléphone : anti-doublon
    uuid: {
      type: DataTypes.CHAR(36),
      allowNull: true,
      unique: true
    },
    id_journee: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    quantite_demandee: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    // Validée, sans le bonus : c'est elle qui limite les ventes
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Saisi à la main, ne sert qu'au stock
    bonus: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    statut: {
      type: DataTypes.ENUM('demandee', 'validee', 'chargee', 'annulee'),
      allowNull: false,
      defaultValue: 'demandee'
    },
    // Bon d'enlèvement du total (après la bascule)
    id_bon: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    source_demande: {
      type: DataTypes.ENUM('mobile', 'web'),
      allowNull: false,
      defaultValue: 'mobile'
    },
    id_user_demande: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    id_user_validation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_validation: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_chargement: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_chargement: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_annulation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    motif_annulation: {
      type: DataTypes.STRING(255),
      allowNull: true
    }
  }, {
    tableName: 'chargements_revendeur',
    timestamps: true
  });

  return ChargementRevendeur;
};
