// Historique des prises en charge d'une commande par un revendeur (commandes livrées par les revendeurs, F1) :
// une ligne par événement, jamais modifiée. Sert en cas de litige (« j'avais la commande ce matin »).
module.exports = (sequelize, DataTypes) => {
  const CommandePrise = sequelize.define('CommandePrise', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    id_commande: { type: DataTypes.INTEGER, allowNull: false },
    id_revendeur: { type: DataTypes.INTEGER, allowNull: false },
    // prise : le revendeur la prend ; renoncee : il la rend ; liberee : le gestionnaire / la clôture la libère ;
    // livree : il l'a livrée (fonctionnalité 2)
    action: { type: DataTypes.ENUM('prise', 'renoncee', 'liberee', 'livree'), allowNull: false },
    quantite: { type: DataTypes.INTEGER, allowNull: true },
    motif: { type: DataTypes.STRING(255), allowNull: true },
    // Qui a fait l'action (le revendeur, ou le gestionnaire / l'admin qui libère)
    id_user: { type: DataTypes.INTEGER, allowNull: true },
    date_action: { type: DataTypes.DATE, allowNull: false },
    // Livraison acceptée après la libération de la commande (F2) : à vérifier par l'admin (page « À vérifier »)
    anomalie: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    anomalie_verifiee_par: { type: DataTypes.INTEGER, allowNull: true },
    anomalie_verifiee_le: { type: DataTypes.DATE, allowNull: true },
    anomalie_commentaire: { type: DataTypes.STRING(500), allowNull: true },
  }, {
    tableName: 'commande_prises',
    timestamps: true,
  });
  return CommandePrise;
};
