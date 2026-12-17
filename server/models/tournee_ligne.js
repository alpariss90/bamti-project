// Ligne d'une tournée (Étape 3, fonctionnalité 1) : un bon, avec le prévu (reste du bon à l'impression), le chargé
// au départ et le ramené au retour. Livré = chargé − ramené. Règles : services/tournees.js.
module.exports = (sequelize, DataTypes) => {
  const TourneeLigne = sequelize.define('TourneeLigne', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    id_tournee: { type: DataTypes.INTEGER, allowNull: false },
    id_bon: { type: DataTypes.INTEGER, allowNull: false },
    quantite_prevue: { type: DataTypes.INTEGER, allowNull: false },
    // Bonus clients F4 (tournées de commandes) : sachets offerts en plus de quantite_prevue, ajoutés au bon
    bonus: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Vides tant que le départ (puis le retour) n'est pas fait
    quantite_chargee: { type: DataTypes.INTEGER, allowNull: true },
    quantite_ramenee: { type: DataTypes.INTEGER, allowNull: true },
  }, {
    tableName: 'tournee_lignes',
    timestamps: true,
  });
  return TourneeLigne;
};
