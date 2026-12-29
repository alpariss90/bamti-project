// models/depense.js
module.exports = (sequelize, DataTypes) => {
  const Depense = sequelize.define('Depense', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    id_type_depense: {
      type: DataTypes.INTEGER,
      allowNull: false,

    },
    id_engin: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_depense: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    montant_depense: {
      type: DataTypes.FLOAT,
      allowNull: false
    },
    observation: {
      type: DataTypes.STRING,
      allowNull: false

    },
    isValid: {
      type: DataTypes.BOOLEAN,
      defaultValue: false
    },
    createdBy: {
      type: DataTypes.STRING,
      allowNull: false
    },
    
     updatedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    updatedBy: {
      type: DataTypes.STRING,
      allowNull: true
    },
    // Qui a fait quoi, par l'identifiant de la personne (rapport journalier d'un utilisateur, F1, 2026-12-28) :
    // createdBy / updatedBy gardent le login (texte), qui ne suit pas un changement de login.
    // Anciennes dépenses : retrouvées par le login (SQL de commandes.txt).
    id_user_creation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    id_user_modification: {   // dernière modification (date : updatedAt)
      type: DataTypes.INTEGER,
      allowNull: true
    },
    id_user_validation: {     // l'admin qui a validé
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_validation: {
      type: DataTypes.DATE,
      allowNull: true
    }
  }, {
    tableName: 'depenses',
    timestamps: true 
  });

  return Depense;
};
