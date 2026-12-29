const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');




// Import du modèle User
const UserModel = require('./user')(sequelize, DataTypes);
const PersonnelModel = require('./personnel')(sequelize, DataTypes);
const ClientModel = require('./client')(sequelize, DataTypes);
const EnginModel = require('./engin')(sequelize, DataTypes);
const ProfilModel = require('./profil')(sequelize, DataTypes);
const ServicePersonModel = require('./service_person')(sequelize, DataTypes);
const CongeModel = require('./conge')(sequelize, DataTypes);
const PlanificationModel = require('./planification')(sequelize, DataTypes);
const MaterielModel = require('./materiel')(sequelize, DataTypes);
const MaterielEntreeModel = require('./materiel_entree')(sequelize, DataTypes);
const MaterielSortieModel = require('./materiel_sortie')(sequelize, DataTypes);
const MaterielRebutModel = require('./materiel_rebut')(sequelize, DataTypes);
const StockSachetEntreeModel = require('./stock_sachet_entree')(sequelize, DataTypes);
const StockSachetSortieModel = require('./stock_sachet_sortie')(sequelize, DataTypes);
const TypeDepenseModel = require('./TypeDepense')(sequelize, DataTypes);
const VenteModel = require('./vente')(sequelize, DataTypes);
const PaiementModel = require('./paiement')(sequelize, DataTypes);
const ClientTmpModel = require('./client_tmp')(sequelize, DataTypes);
const VenteTmpModel = require('./vente_tmp')(sequelize, DataTypes);
const PaiementTmpModel = require('./paiement_tmp')(sequelize, DataTypes);
const MontantPersonnelModel = require('./montant_personnel')(sequelize, DataTypes);
const SalaireModel = require('./salaire')(sequelize, DataTypes);
const PersonnelAvanceModel = require('./personnel_avance')(sequelize, DataTypes);
const DepenseModel = require('./depense')(sequelize, DataTypes);
const MvtMatiereModel = require('./mvt_matiere')(sequelize, DataTypes);
const CommandeModel = require('./commande')(sequelize, DataTypes);
const TicketModel = require('./ticket')(sequelize, DataTypes);
const RevendeurModel = require('./revendeur')(sequelize, DataTypes);
const RevendeurTauxGainModel = require('./revendeur_taux_gain')(sequelize, DataTypes);
const ClientClientTmpModel = require('./client_client_tmp')(sequelize, DataTypes);
const ReservationModel = require('./reservation')(sequelize, DataTypes);
const RapportEnvoyeModel = require('./rapport_envoye')(sequelize, DataTypes);
const UserLogModel = require('./user_log')(sequelize, DataTypes);
const CaisseJourneeModel = require('./caisse_journee')(sequelize, DataTypes);
const CaisseRemiseModel = require('./caisse_remise')(sequelize, DataTypes);
const CaisseRemiseLigneModel = require('./caisse_remise_ligne')(sequelize, DataTypes);
const BonEnlevementModel = require('./bon_enlevement')(sequelize, DataTypes);
const MouvementStockModel = require('./mouvement_stock')(sequelize, DataTypes);
const InventaireModel = require('./inventaire')(sequelize, DataTypes);
const MembreFamilleModel = require('./membre_famille')(sequelize, DataTypes);
const CarteModel = require('./carte')(sequelize, DataTypes);
const JourneeRevendeurModel = require('./journee_revendeur')(sequelize, DataTypes);
const ChargementRevendeurModel = require('./chargement_revendeur')(sequelize, DataTypes);
const RetourRevendeurModel = require('./retour_revendeur')(sequelize, DataTypes);
const TourneeModel = require('./tournee')(sequelize, DataTypes);
const TourneeLigneModel = require('./tournee_ligne')(sequelize, DataTypes);
const CommandePriseModel = require('./commande_prise')(sequelize, DataTypes);
const EnvoiRefuseModel = require('./envoi_refuse')(sequelize, DataTypes);
const ServiceUsineModel = require('./service_usine')(sequelize, DataTypes);
const CarteMouvementModel = require('./carte_mouvement')(sequelize, DataTypes);
const SortieChauffeurModel = require('./sortie_chauffeur')(sequelize, DataTypes);
//relations entre les tables
ClientModel.hasMany(VenteModel, { foreignKey: 'id_client', onDelete: 'CASCADE' });
VenteModel.belongsTo(ClientModel, { foreignKey: 'id_client' });
VenteModel.hasMany(PaiementModel, { foreignKey: 'id_vente', onDelete: 'CASCADE' });
PaiementModel.belongsTo(VenteModel, { foreignKey: 'id_vente' });
// Qui a encaissé le paiement (vide pour les anciens versements)
PaiementModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'encaisseur', constraints: false });
ClientTmpModel.hasMany(VenteTmpModel, { foreignKey: 'id_client', as: 'Ventes', onDelete: 'CASCADE' });
VenteTmpModel.belongsTo(ClientTmpModel, { foreignKey: 'id_client', as: 'Client' });
VenteTmpModel.hasMany(PaiementTmpModel, { foreignKey: 'id_vente', as: 'Paiements', onDelete: 'CASCADE' });
PaiementTmpModel.belongsTo(VenteTmpModel, { foreignKey: 'id_vente', as: 'vente' });
PersonnelModel.hasOne(MontantPersonnelModel, { foreignKey: 'id_personnel', onDelete: 'CASCADE' });
MontantPersonnelModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel' });

PersonnelModel.hasMany(PersonnelAvanceModel, { foreignKey: 'id_personnel', as: 'avances' });
PersonnelAvanceModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel', as: 'personnel' });

PersonnelModel.hasMany(SalaireModel, { foreignKey: 'id_personnel', as: 'salaires' });
SalaireModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel', as: 'personnel' });
DepenseModel.belongsTo(TypeDepenseModel, { foreignKey: 'id_type_depense', as: 'typeDepense' });
TypeDepenseModel.hasMany(DepenseModel, { foreignKey: 'id_type_depense', as: 'depenses' });

DepenseModel.belongsTo(EnginModel, { foreignKey: 'id_engin', as: 'engin' });
EnginModel.hasMany(DepenseModel, { foreignKey: 'id_engin', as: 'depenses' });

PersonnelModel.belongsTo(ProfilModel, { foreignKey: 'id_profil', as: 'profil' });
ProfilModel.hasMany(PersonnelModel, { foreignKey: 'id_profil', as: 'personnels' });

PersonnelModel.hasMany(ServicePersonModel, { foreignKey: 'id_personnel', as: 'services' });
ServicePersonModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel', as: 'personnel' });

PersonnelModel.hasMany(CongeModel, { foreignKey: 'id_personnel', as: 'conges' });
CongeModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel', as: 'personnel' });

PersonnelModel.hasMany(PlanificationModel, { foreignKey: 'id_personnel', as: 'planifications' });
PlanificationModel.belongsTo(PersonnelModel, { foreignKey: 'id_personnel', as: 'personnel' });

MaterielModel.hasMany(MaterielEntreeModel, { foreignKey: 'id_materiel', as: 'entrees' });
MaterielEntreeModel.belongsTo(MaterielModel, { foreignKey: 'id_materiel', as: 'materiel' });

MaterielModel.hasMany(MaterielSortieModel, { foreignKey: 'id_materiel', as: 'sorties' });
MaterielSortieModel.belongsTo(MaterielModel, { foreignKey: 'id_materiel', as: 'materiel' });

MaterielModel.hasMany(MaterielRebutModel, { foreignKey: 'id_materiel', as: 'rebuts' });
MaterielRebutModel.belongsTo(MaterielModel, { foreignKey: 'id_materiel', as: 'materiel' });
ClientModel.hasMany(CommandeModel, { foreignKey: 'id_client', onDelete: 'CASCADE' });
CommandeModel.belongsTo(ClientModel, { foreignKey: 'id_client' });
TicketModel.belongsTo(ClientModel, { foreignKey: 'id_client' });
ClientModel.hasMany(TicketModel, { foreignKey: 'id_client', onDelete: 'CASCADE' });

// Revendeur <-> User
RevendeurModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'user' });
UserModel.hasOne(RevendeurModel, { foreignKey: 'id_user', as: 'revendeur' });

// User <-> UserLog (historique des connexions)
UserModel.hasMany(UserLogModel, { foreignKey: 'id_user', as: 'logs' });
UserLogModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'user' });

// Clôture de caisse : journée -> remises (via les lignes) -> utilisateurs
CaisseJourneeModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'caissier', constraints: false });
CaisseJourneeModel.belongsTo(UserModel, { foreignKey: 'id_detenteur', as: 'detenteur', constraints: false });
CaisseJourneeModel.hasMany(CaisseRemiseLigneModel, { foreignKey: 'id_journee', as: 'lignes' });
CaisseRemiseModel.belongsTo(UserModel, { foreignKey: 'id_expediteur', as: 'expediteur', constraints: false });
CaisseRemiseModel.belongsTo(UserModel, { foreignKey: 'id_destinataire', as: 'destinataire', constraints: false });
CaisseRemiseModel.hasMany(CaisseRemiseLigneModel, { foreignKey: 'id_remise', as: 'lignes' });
CaisseRemiseLigneModel.belongsTo(CaisseRemiseModel, { foreignKey: 'id_remise', as: 'remise' });
CaisseRemiseLigneModel.belongsTo(CaisseJourneeModel, { foreignKey: 'id_journee', as: 'journee' });

// Stock d'eau réel : bons d'enlèvement -> mouvements physiques (services/stockEau.js)
BonEnlevementModel.hasMany(MouvementStockModel, { foreignKey: 'id_bon', as: 'mouvements', constraints: false });
MouvementStockModel.belongsTo(BonEnlevementModel, { foreignKey: 'id_bon', as: 'bon', constraints: false });
BonEnlevementModel.belongsTo(ClientModel, { foreignKey: 'id_client', as: 'client', constraints: false });
MouvementStockModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'auteur', constraints: false });
InventaireModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'auteur', constraints: false });

// Cartes à code-barres (services/cartes.js)
CarteModel.belongsTo(ClientModel, { foreignKey: 'id_client', as: 'client', constraints: false });
CarteModel.belongsTo(MembreFamilleModel, { foreignKey: 'id_membre', as: 'membre', constraints: false });

// Journée du revendeur (services/journeeRevendeur.js)
JourneeRevendeurModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'revendeur', constraints: false });
JourneeRevendeurModel.hasMany(ChargementRevendeurModel, { foreignKey: 'id_journee', as: 'chargements', constraints: false });
ChargementRevendeurModel.belongsTo(JourneeRevendeurModel, { foreignKey: 'id_journee', as: 'journee', constraints: false });
ChargementRevendeurModel.belongsTo(BonEnlevementModel, { foreignKey: 'id_bon', as: 'bon', constraints: false });
JourneeRevendeurModel.hasOne(RetourRevendeurModel, { foreignKey: 'id_journee', as: 'retour', constraints: false });
RetourRevendeurModel.belongsTo(JourneeRevendeurModel, { foreignKey: 'id_journee', as: 'journee', constraints: false });

// Tournées de livraison (services/tournees.js) : feuille -> lignes -> bons
TourneeModel.hasMany(TourneeLigneModel, { foreignKey: 'id_tournee', as: 'lignes', constraints: false });
TourneeLigneModel.belongsTo(TourneeModel, { foreignKey: 'id_tournee', as: 'tournee', constraints: false });
TourneeLigneModel.belongsTo(BonEnlevementModel, { foreignKey: 'id_bon', as: 'bon', constraints: false });
// Commandes livrées par les revendeurs (F1) : revendeur qui a pris la commande, historique des prises en charge
CommandeModel.belongsTo(UserModel, { foreignKey: 'id_revendeur_prise', as: 'revendeurPrise', constraints: false });
CommandeModel.hasMany(CommandePriseModel, { foreignKey: 'id_commande', as: 'prises', constraints: false });
CommandePriseModel.belongsTo(CommandeModel, { foreignKey: 'id_commande', as: 'commande', constraints: false });
CommandePriseModel.belongsTo(UserModel, { foreignKey: 'id_revendeur', as: 'revendeur', constraints: false });
CommandePriseModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'auteur', constraints: false });
// Envois refusés (correction G1)
EnvoiRefuseModel.belongsTo(UserModel, { foreignKey: 'id_revendeur', as: 'revendeur', constraints: false });
EnvoiRefuseModel.belongsTo(UserModel, { foreignKey: 'decide_par', as: 'decideur', constraints: false });
// Services de l'usine (2026-12-12) : la personne, qui a ouvert, qui a confirmé la fermeture
ServiceUsineModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'personne', constraints: false });
ServiceUsineModel.belongsTo(UserModel, { foreignKey: 'id_user_ouverture', as: 'ouvreur', constraints: false });
ServiceUsineModel.belongsTo(UserModel, { foreignKey: 'id_user_fermeture', as: 'fermeur', constraints: false });
MouvementStockModel.belongsTo(TourneeModel, { foreignKey: 'id_tournee', as: 'tournee', constraints: false });

// Relevé des cartes (services/carteComptes.js)
CarteModel.hasMany(CarteMouvementModel, { foreignKey: 'id_carte', as: 'mouvements', constraints: false });
CarteMouvementModel.belongsTo(CarteModel, { foreignKey: 'id_carte', as: 'carte', constraints: false });
CarteMouvementModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'auteur', constraints: false });

// Sorties chauffeur (services/sortiesChauffeur.js) : le bon de la sortie, l'admin qui l'a autorisée
SortieChauffeurModel.belongsTo(BonEnlevementModel, { foreignKey: 'id_bon', as: 'bon', constraints: false });
SortieChauffeurModel.belongsTo(UserModel, { foreignKey: 'id_user', as: 'auteur', constraints: false });


// Synchronisation automatique
/*sequelize.sync({ alter: true }) 
  .then(() => {
    console.log(' Base de données synchronisée (User).');
  })
  .catch((err) => {
    console.error(' Erreur de synchronisation :', err);
});*/

module.exports = {
  sequelize,
  User: UserModel,
  Personnel: PersonnelModel, 
  Client: ClientModel,
  Engin:EnginModel,
  Profil:ProfilModel,
  ServicePerson:ServicePersonModel,
  Conge:CongeModel,
  Planification:PlanificationModel,
  Materiel:MaterielModel,
  MaterielEntree:MaterielEntreeModel,
  MaterielSortie:MaterielSortieModel,
  MaterielRebut:MaterielRebutModel,
  StockSachetEntree:StockSachetEntreeModel,
  StockSachetSortie:StockSachetSortieModel,
  TypeDepense:TypeDepenseModel,
  Vente:VenteModel,
  Paiement:PaiementModel,
  ClientTmp: ClientTmpModel,
  VenteTmp: VenteTmpModel,
  PaiementTmp: PaiementTmpModel,
  MontantPersonnel:MontantPersonnelModel,
  PersonnelAvance:PersonnelAvanceModel,
  Salaire:SalaireModel,
  Depense:DepenseModel,
  MvtMatiere:MvtMatiereModel,
  Commande:CommandeModel,
  Ticket: TicketModel,
  Revendeur: RevendeurModel,
  RevendeurTauxGain: RevendeurTauxGainModel,
  ClientClientTmp: ClientClientTmpModel,
  Reservation: ReservationModel,
  RapportEnvoye: RapportEnvoyeModel,
  CaisseJournee: CaisseJourneeModel,
  CaisseRemise: CaisseRemiseModel,
  CaisseRemiseLigne: CaisseRemiseLigneModel,
  UserLog: UserLogModel,
  BonEnlevement: BonEnlevementModel,
  MouvementStock: MouvementStockModel,
  Inventaire: InventaireModel,
  MembreFamille: MembreFamilleModel,
  Carte: CarteModel,
  JourneeRevendeur: JourneeRevendeurModel,
  ChargementRevendeur: ChargementRevendeurModel,
  RetourRevendeur: RetourRevendeurModel,
  Tournee: TourneeModel,
  TourneeLigne: TourneeLigneModel,
  CommandePrise: CommandePriseModel,
  EnvoiRefuse: EnvoiRefuseModel,
  ServiceUsine: ServiceUsineModel,
  CarteMouvement: CarteMouvementModel,
  SortieChauffeur: SortieChauffeurModel,
};
