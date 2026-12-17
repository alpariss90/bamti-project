module.exports = (sequelize, DataTypes) => {
  const StockSachetEntree = sequelize.define('StockSachetEntree', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    date_production: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    observation: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    createdBy: {
      type: DataTypes.STRING,
      allowNull: true
    },
    // Étape 2 : numéro anti-doublon de l'application de scan (production saisie hors ligne puis renvoyée)
    uuid: {
      type: DataTypes.STRING(36),
      allowNull: true,
      unique: true
    },
    // Étape 2 : qui a saisi la production (createdBy garde le login, en texte, pour l'historique)
    id_user: {
      type: DataTypes.INTEGER,
      allowNull: true
    }
  }, {
    tableName: 'stock_sachet_entrees',
    timestamps: true
  });

  return StockSachetEntree;
};
