// Sortie chauffeur (2026-12-25) : un chauffeur part vendre en ville, sans application.
// autorisee (admin, bon créé) → chargee (usine, bon retiré en totalité) → rentree (usine, ramené remis en stock,
// bon clôturé) → repartie (admin / gestionnaire : ventes par client, manque du chauffeur) ; ou annulee (avant chargement).
// Règles : services/sortiesChauffeur.js
module.exports = (sequelize, DataTypes) => {
  const SortieChauffeur = sequelize.define('SortieChauffeur', {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    // Jour de la sortie : le chargement se fait ce jour-là, les ventes de la répartition portent cette date
    date_sortie: {
      type: DataTypes.DATEONLY,
      allowNull: false
    },
    // Champs libres (pas de liste de chauffeurs pour l'instant)
    chauffeur: {
      type: DataTypes.STRING(100),
      allowNull: false
    },
    immatriculation: {
      type: DataTypes.STRING(30),
      allowNull: false
    },
    // Sachets à charger (jamais de bonus à la sortie)
    quantite: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    statut: {
      type: DataTypes.ENUM('autorisee', 'chargee', 'rentree', 'repartie', 'annulee'),
      allowNull: false,
      defaultValue: 'autorisee'
    },
    // Bon d'enlèvement de la sortie (origine « sortie ») : le même bon, même si l'admin change la quantité
    id_bon: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Sachets ramenés au retour (consommé = quantite − ramene)
    ramene: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    commentaire_retour: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    // Répartition (fonctionnalité 6) : vendus, bonus offerts, manque du chauffeur (consommé − vendus − bonus)
    vendu: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    bonus: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    manque: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    id_user: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    id_user_chargement: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_chargement: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_retour: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_retour: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_repartition: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    date_repartition: {
      type: DataTypes.DATE,
      allowNull: true
    },
    id_user_annulation: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    motif_annulation: {
      type: DataTypes.STRING(255),
      allowNull: true
    }
  }, {
    tableName: 'sorties_chauffeur',
    timestamps: true
  });

  return SortieChauffeur;
};
