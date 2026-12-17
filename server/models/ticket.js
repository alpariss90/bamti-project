module.exports = (sequelize, DataTypes) => {
  const Ticket = sequelize.define('Ticket', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
   
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    // Bonus clients F3 (services/bonus.js) : sachets offerts en plus, sur le bon ; jamais payés
    bonus: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    id_client: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    nom_chauffeur: {
      type: DataTypes.STRING,
      allowNull: false
    },
    marque_voiture: {
      type: DataTypes.STRING,
      allowNull: false
    },
    statut: {
      type: DataTypes.STRING,
      allowNull: false
    },
     date_livraison: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null
    },
    // Étape 3 F8 (après la bascule) : bon remis par la caissière à la personne envoyée par le client
    date_remise_bon: { type: DataTypes.DATE, allowNull: true },
    id_user_remise: { type: DataTypes.INTEGER, allowNull: true },
    // Bonus clients F6 (suivi) : qui a créé le ticket (et donc décidé de son bonus) ; vide pour les anciens tickets
    id_user: { type: DataTypes.INTEGER, allowNull: true }
  }, {
    tableName: 'tickets',
    timestamps: true
  });

  return Ticket;
};
