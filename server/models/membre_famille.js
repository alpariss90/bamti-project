// Membre de la famille : chacun a sa carte famille (pas de table « familles »)
module.exports = (sequelize, DataTypes) => {
  const MembreFamille = sequelize.define('MembreFamille', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    nom: {
      type: DataTypes.STRING(100),
      allowNull: false
    },
    prenom: {
      type: DataTypes.STRING(100),
      allowNull: true
    },
    telephone: {
      type: DataTypes.STRING(30),
      allowNull: true
    },
    actif: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true
    },
    // Plafonds facultatifs (Étape 4, pas encore utilisés) : vide = pas de plafond
    plafond_jour: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    plafond_mois: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Étape 4 (décision du 2026-11-27) : jour, SEMAINE, mois — la semaine remplace l'année
    plafond_semaine: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Dernière modification des plafonds (Étape 4 F3) : quand et par qui (admin)
    plafonds_modifies_le: { type: DataTypes.DATE, allowNull: true },
    plafonds_modifies_par: { type: DataTypes.INTEGER, allowNull: true }
  }, {
    tableName: 'membres_famille',
    timestamps: true
  });

  return MembreFamille;
};
