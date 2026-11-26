// Retour du soir d'une journée revendeur (un par journée) : photographie des chiffres, dette en sachets, anomalie.
// Règles : services/journeeRevendeur.js
module.exports = (sequelize, DataTypes) => {
  const RetourRevendeur = sequelize.define('RetourRevendeur', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    id_journee: {
      type: DataTypes.INTEGER,
      allowNull: false,
      unique: true
    },
    // Chargé (sans bonus)
    charge: { type: DataTypes.INTEGER, allowNull: false },
    bonus_charge: { type: DataTypes.INTEGER, allowNull: false },
    // Ventes du jour reçues du téléphone
    vendu: { type: DataTypes.INTEGER, allowNull: false },
    ramene: { type: DataTypes.INTEGER, allowNull: false },
    bonus_ramene: { type: DataTypes.INTEGER, allowNull: false },
    // « Bonus correct », sinon manque saisi à la main
    bonus_correct: { type: DataTypes.BOOLEAN, allowNull: false },
    manque_bonus: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // chargé − vendu − ramené (si positif)
    manque_sachets: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Ramené au-delà du dû : anomalie, pas de crédit
    surplus: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // manque_sachets + manque_bonus
    dette: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    anomalie: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Vérification de l'anomalie par l'admin (page Revendeurs → « À vérifier »)
    anomalie_verifiee_par: { type: DataTypes.INTEGER, allowNull: true },
    anomalie_verifiee_le: { type: DataTypes.DATE, allowNull: true },
    anomalie_commentaire: { type: DataTypes.STRING(500), allowNull: true },
    commentaire: { type: DataTypes.STRING(500), allowNull: true },
    // Magasinier ou gestionnaire
    id_user: { type: DataTypes.INTEGER, allowNull: false }
  }, {
    tableName: 'retours_revendeur',
    timestamps: true
  });

  return RetourRevendeur;
};
