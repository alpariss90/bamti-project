// Historique du gain par sachet d'un revendeur (décision du 2026-12-29) : une ligne par taux, valable à partir de
// date_debut (jour de Niamey) jusqu'à la ligne suivante. revendeurs.gain_par_sachet garde le taux actuel.
// Le taux d'une vente est celui en vigueur à sa date de vente (services/gainRevendeur.js).
module.exports = (sequelize, DataTypes) => {
  const RevendeurTauxGain = sequelize.define('RevendeurTauxGain', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    id_revendeur: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    taux: {
      type: DataTypes.FLOAT,
      allowNull: false
    },
    date_debut: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    id_user: {
      type: DataTypes.INTEGER,
      allowNull: true
    }
  }, {
    tableName: 'revendeur_taux_gain',
    timestamps: true
  });

  return RevendeurTauxGain;
};
