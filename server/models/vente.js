module.exports = (sequelize, DataTypes) => {
  const Vente = sequelize.define('Vente', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    // Identifiant unique donné par le téléphone revendeur (anti-doublon) ; vide pour une saisie au guichet
    uuid: {
      type: DataTypes.CHAR(36),
      allowNull: true,
      unique: true
    },
    // « carte » : chargement d'une carte client (Étape 4 F7) — payée, sans bon ni sortie de stock (les sachets
    // sortent au retrait avec la carte)
    type_vente: {
      type: DataTypes.ENUM('livrer', 'usine', 'carte'),
      allowNull: false
    },
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    // Sachets offerts en plus de la quantité achetée (services/bonus.js) : sortent avec le bon, jamais payés
    bonus: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0
    },
    observation:{
      type: DataTypes.STRING,
      allowNull: true,
    },
    type_paiement: {
      type: DataTypes.ENUM('total', 'echellonner'),
      allowNull: false
    },
    montant: {
      type: DataTypes.FLOAT,
      allowNull: false,
      
    },
    prix_unitaire: {
      type: DataTypes.FLOAT,
      allowNull: false
    },
    date_vente: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    id_client: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    user: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    // Obligatoire pour une vente livrée, toujours vide pour une vente usine
    livreur: {
      type: DataTypes.STRING(100),
      allowNull: true
    },
    // Bonus clients F6 (suivi) : d'où vient le bonus de cette vente, pour le compter une seule fois et savoir qui
    // l'a décidé — vente (caisse), carte, ticket (décidé à la création du ticket), commande (décidé à la création
    // de la feuille de tournée), sortie (répartition d'une sortie chauffeur, 2026-12-25). Vide pour les autres
    // ventes (réservations, revendeurs) et les anciennes.
    bonus_origine: {
      type: DataTypes.ENUM('vente', 'carte', 'ticket', 'commande', 'sortie'),
      allowNull: true,
      defaultValue: null
    },
    // Sortie chauffeur (2026-12-25) : vente de la répartition d'une sortie. Elle n'a pas de bon : ses sachets
    // (bonus compris) sont sortis avec le bon de la sortie.
    id_sortie: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null
    }
  }, {
    tableName: 'ventes',
    timestamps: true
  });

  return Vente;
};
