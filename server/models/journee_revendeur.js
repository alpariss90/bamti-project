// Journée d'un revendeur (une par revendeur et par jour) : ouverte → cloturee → controlee (retour fait).
// Règles : services/journeeRevendeur.js
module.exports = (sequelize, DataTypes) => {
  const JourneeRevendeur = sequelize.define('JourneeRevendeur', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    // Le revendeur (users.id, profil revendeur)
    id_user: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    date_journee: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    statut: {
      type: DataTypes.ENUM('ouverte', 'cloturee', 'controlee'),
      allowNull: false,
      defaultValue: 'ouverte'
    },
    // gestionnaire = clôture de secours (téléphone indisponible)
    cloture_par: {
      type: DataTypes.ENUM('revendeur', 'gestionnaire'),
      allowNull: true
    },
    id_user_cloture: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_cloture: {
      type: DataTypes.DATE,
      allowNull: true
    },
    commentaire_cloture: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    // Vérification d'une clôture de secours par l'admin (page Revendeurs → « À vérifier »)
    secours_verifie_par: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    secours_verifie_le: {
      type: DataTypes.DATE,
      allowNull: true
    },
    secours_commentaire: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    // Clôture de caisse (remise d'argent)
    id_caisse_journee: {
      type: DataTypes.INTEGER,
      allowNull: true
    }
  }, {
    tableName: 'journees_revendeur',
    timestamps: true
  });

  return JourneeRevendeur;
};
