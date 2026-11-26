// Carte à code-barres d'un client ou d'un membre de la famille (règles : services/cartes.js)
module.exports = (sequelize, DataTypes) => {
  const Carte = sequelize.define('Carte', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    // 12 chiffres, le dernier est un chiffre de contrôle (Luhn)
    numero: {
      type: DataTypes.CHAR(12),
      allowNull: false,
      unique: true
    },
    type: {
      type: DataTypes.ENUM('client', 'famille'),
      allowNull: false
    },
    id_client: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    id_membre: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Client prépayé (Étape 4, pas encore utilisé)
    solde_sachets: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    actif: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true
    },
    // Carte perdue : id de la nouvelle carte
    remplacee_par: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    motif_desactivation: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    date_desactivation: {
      type: DataTypes.DATE,
      allowNull: true
    },
    // Qui a créé la carte
    id_user: {
      type: DataTypes.INTEGER,
      allowNull: true
    }
  }, {
    tableName: 'cartes',
    timestamps: true
  });

  return Carte;
};
