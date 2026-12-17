// Envois refusés à la synchronisation de l'application revendeur (correction G1, décisions du 2026-12-03) :
// une ligne par élément refusé (son uuid), avec tout ce que le téléphone a envoyé, le dernier motif, et la décision
// du gestionnaire / de l'admin (forcer l'acceptation ou rejeter). Gardé pour toujours (historique).
module.exports = (sequelize, DataTypes) => {
  const EnvoiRefuse = sequelize.define('EnvoiRefuse', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    uuid: { type: DataTypes.CHAR(36), allowNull: false, unique: true },
    id_revendeur: { type: DataTypes.INTEGER, allowNull: false },
    type: { type: DataTypes.ENUM('vente', 'versement'), allowNull: false },
    // Versement : la vente à laquelle il se rapporte (rejetée → versement rejeté aussi)
    vente_uuid: { type: DataTypes.CHAR(36), allowNull: true },
    // Ce que le téléphone a envoyé, tel quel (JSON)
    contenu: { type: DataTypes.TEXT, allowNull: false },
    motif: { type: DataTypes.STRING(500), allowNull: false },
    // en_attente : le gestionnaire doit décider ; acceptee : forcée (ou passée à un nouvel envoi) ; rejetee : abandonnée
    statut: { type: DataTypes.ENUM('en_attente', 'acceptee', 'rejetee'), allowNull: false, defaultValue: 'en_attente' },
    nb_envois: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    premier_envoi: { type: DataTypes.DATE, allowNull: false },
    dernier_envoi: { type: DataTypes.DATE, allowNull: false },
    decide_par: { type: DataTypes.INTEGER, allowNull: true },
    decide_le: { type: DataTypes.DATE, allowNull: true },
    motif_decision: { type: DataTypes.STRING(255), allowNull: true },
    // Envoi forcé : vérifié ensuite par l'admin (page « À vérifier », fonctionnalité 2)
    verifie_par: { type: DataTypes.INTEGER, allowNull: true },
    verifie_le: { type: DataTypes.DATE, allowNull: true },
    verifie_commentaire: { type: DataTypes.STRING(500), allowNull: true },
  }, {
    tableName: 'envois_refuses',
    timestamps: true,
  });
  return EnvoiRefuse;
};
