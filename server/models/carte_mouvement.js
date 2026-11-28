// Relevé d'une carte (Étape 4, fonctionnalité 1) : une ligne par opération, jamais modifiée ni effacée.
// Règles : services/carteComptes.js. Carte client : chargement (+), retrait (−), transfert (carte perdue) ;
// carte famille : dotation (sachets pris), exception (quantité autorisée en plus par l'admin) ; annulation = ligne
// inverse d'une ligne précédente.
module.exports = (sequelize, DataTypes) => {
  const CarteMouvement = sequelize.define('CarteMouvement', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    id_carte: { type: DataTypes.INTEGER, allowNull: false },
    type: {
      type: DataTypes.ENUM('chargement', 'retrait', 'dotation', 'exception', 'transfert_sortant', 'transfert_entrant', 'annulation'),
      allowNull: false,
    },
    // Toujours positive ; le sens est donné par le type
    quantite: { type: DataTypes.INTEGER, allowNull: false },
    // Effet sur le solde de la carte client (+ / −) ; 0 pour la famille (elle n'a pas de solde)
    effet_solde: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    id_vente: { type: DataTypes.INTEGER, allowNull: true },
    id_bon: { type: DataTypes.INTEGER, allowNull: true },
    id_mouvement_annule: { type: DataTypes.INTEGER, allowNull: true, unique: true },
    motif: { type: DataTypes.STRING(255), allowNull: true },
    id_user: { type: DataTypes.INTEGER, allowNull: true },
    date_operation: { type: DataTypes.DATE, allowNull: false },
  }, {
    tableName: 'carte_mouvements',
    timestamps: true,
  });
  return CarteMouvement;
};
