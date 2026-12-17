// Services de l'usine (décisions du 2026-12-12) : période de travail d'une personne du profil usine, de l'ouverture
// (par le gestionnaire ou l'admin) à la fermeture (demandée par la personne sur sa tablette, confirmée par le
// gestionnaire ou l'admin). Pas lié au jour du calendrier (un service peut passer minuit). Au plus un service non
// fermé par personne. Le rapport du service = ses opérations entre ouvert_le et fin_demandee_le (services/serviceUsine.js).
module.exports = (sequelize, DataTypes) => {
  const ServiceUsine = sequelize.define('ServiceUsine', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    id_user: { type: DataTypes.INTEGER, allowNull: false },
    // ouvert : la personne travaille ; fin_demandee : elle a terminé (bloquée), le gestionnaire doit confirmer ;
    // ferme : confirmé, définitif
    statut: { type: DataTypes.ENUM('ouvert', 'fin_demandee', 'ferme'), allowNull: false, defaultValue: 'ouvert' },
    ouvert_le: { type: DataTypes.DATE, allowNull: false },
    id_user_ouverture: { type: DataTypes.INTEGER, allowNull: false },
    stock_debut: { type: DataTypes.INTEGER, allowNull: true }, // stock physique de sachets à l'ouverture (information)
    fin_demandee_le: { type: DataTypes.DATE, allowNull: true },
    nb_annulations_fin: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    ferme_le: { type: DataTypes.DATE, allowNull: true },
    id_user_fermeture: { type: DataTypes.INTEGER, allowNull: true },
    stock_fin: { type: DataTypes.INTEGER, allowNull: true }, // stock physique à la confirmation (information)
    commentaire: { type: DataTypes.STRING(255), allowNull: true },
  }, {
    tableName: 'services_usine',
    timestamps: true,
  });

  return ServiceUsine;
};
