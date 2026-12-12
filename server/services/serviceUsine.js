// Services de l'usine (décisions du 2026-12-12). Une personne du profil « usine » ne fait une opération (sortie,
// retour, chargement, retour du soir, tournée, production, perte, inventaire), sur sa tablette comme sur le web,
// que pendant son service OUVERT. Interrupteur : config/usine.js (servicesActifs).
//
//   1. le gestionnaire ou l'admin OUVRE le service de la personne (stock du moment noté) ;
//   2. la personne TERMINE son service sur sa tablette (en ligne ; la tablette envoie tout d'abord) → « fin demandée » :
//      elle est bloquée ;
//   3. tant que ce n'est pas confirmé, elle peut ANNULER la fin et continuer ;
//   4. le gestionnaire ou l'admin CONFIRME la fermeture (stock du moment noté) → « fermé », définitif.
// Pas de fermeture directe sans demande de la personne (sinon des opérations restées sur sa tablette fausseraient le
// stock). Au plus un service non fermé par personne ; plusieurs personnes peuvent avoir un service ouvert en même
// temps. Le profil gestionnaire n'est jamais soumis au service (saisies de secours).
const { Op } = require('sequelize');
const db = require('../models');
const CONFIG = require('../config/usine');
const stockEau = require('./stockEau');

const { ServiceUsine, User, sequelize } = db;

const PROFIL_SOUMIS = 'usine';
// Une opération faite hors ligne porte l'heure de la tablette (contrôlée à 5 minutes près)
const TOLERANCE_HEURE_MS = 5 * 60 * 1000;

class ErreurService extends Error {}

const actif = () => Boolean(CONFIG.servicesActifs);
const estSoumis = user => Boolean(user) && user.profil === PROFIL_SOUMIS;

function avecTransaction(transaction, travail) {
  return transaction ? travail(transaction) : sequelize.transaction(travail);
}

const stockPhysique = async t => (await stockEau.calculerStocks(t)).physique;

// Dernier service non fermé de la personne (ouvert ou fin demandée), ou null
function serviceEnCours(idUser, transaction, { verrou = false } = {}) {
  return ServiceUsine.findOne({
    where: { id_user: idUser, statut: { [Op.in]: ['ouvert', 'fin_demandee'] } },
    order: [['id', 'DESC']],
    transaction,
    ...(verrou && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
}

// Personne du profil usine, active ; verrouillée pour que deux ouvertures simultanées ne passent pas toutes les deux
async function personneUsine(idUser, t) {
  const user = await User.findByPk(idUser, { transaction: t, lock: t.LOCK.UPDATE });
  if (!user || !user.isActive) throw new ErreurService('Personne introuvable ou compte désactivé.');
  if (user.profil !== PROFIL_SOUMIS) throw new ErreurService('Seule une personne du profil « usine » a un service.');
  return user;
}

// 1. Ouverture par le gestionnaire ou l'admin
async function ouvrir({ id_user, par }, transaction) {
  return avecTransaction(transaction, async t => {
    const user = await personneUsine(id_user, t);
    const enCours = await serviceEnCours(user.id, t, { verrou: true });
    if (enCours) {
      throw new ErreurService(enCours.statut === 'ouvert'
        ? `${user.nom} a déjà un service ouvert.`
        : `${user.nom} a demandé la fin de son service : confirmez d’abord sa fermeture.`);
    }
    return ServiceUsine.create({
      id_user: user.id, statut: 'ouvert', ouvert_le: new Date(), id_user_ouverture: par, stock_debut: await stockPhysique(t),
    }, { transaction: t });
  });
}

// 2. Fin demandée par la personne (sa tablette a tout envoyé avant d'appeler)
async function demanderFin({ id_user }, transaction) {
  return avecTransaction(transaction, async t => {
    const s = await serviceEnCours(id_user, t, { verrou: true });
    if (!s) throw new ErreurService('Vous n’avez pas de service ouvert.');
    if (s.statut === 'fin_demandee') return s; // déjà demandée (renvoi après une coupure)
    await s.update({ statut: 'fin_demandee', fin_demandee_le: new Date() }, { transaction: t });
    return s;
  });
}

// 3. Annulation de la fin par la personne, tant que le gestionnaire n'a pas confirmé
async function annulerFin({ id_user }, transaction) {
  return avecTransaction(transaction, async t => {
    const s = await serviceEnCours(id_user, t, { verrou: true });
    if (!s) {
      const dernier = await ServiceUsine.findOne({ where: { id_user }, order: [['id', 'DESC']], transaction: t });
      throw new ErreurService(dernier && dernier.statut === 'ferme'
        ? 'Votre service a déjà été fermé par le gestionnaire : demandez-lui d’en ouvrir un nouveau.'
        : 'Vous n’avez pas de service en cours.');
    }
    if (s.statut === 'ouvert') return s; // rien à annuler (renvoi après une coupure)
    await s.update({ statut: 'ouvert', fin_demandee_le: null, nb_annulations_fin: s.nb_annulations_fin + 1 }, { transaction: t });
    return s;
  });
}

// 4. Confirmation de la fermeture par le gestionnaire ou l'admin (seulement après la demande de la personne)
async function confirmer({ id_service, par, commentaire }, transaction) {
  return avecTransaction(transaction, async t => {
    const s = await ServiceUsine.findByPk(id_service, { transaction: t, lock: t.LOCK.UPDATE });
    if (!s) throw new ErreurService('Service introuvable.');
    if (s.statut === 'ferme') throw new ErreurService('Ce service est déjà fermé.');
    if (s.statut !== 'fin_demandee') {
      throw new ErreurService('La personne n’a pas encore terminé son service sur sa tablette : elle doit d’abord toucher « Terminer mon service ».');
    }
    const texte = String(commentaire || '').trim().slice(0, 255) || null;
    await s.update({
      statut: 'ferme', ferme_le: new Date(), id_user_fermeture: par, stock_fin: await stockPhysique(t), commentaire: texte,
    }, { transaction: t });
    return s;
  });
}

// Contrôle avant une opération : rien si la règle n'est pas active ou si la personne n'y est pas soumise ;
// sinon son service ouvert (ou ErreurService avec le message à montrer).
async function exigerServiceOuvert(user, transaction) {
  if (!actif() || !estSoumis(user)) return null;
  const s = await serviceEnCours(user.id, transaction);
  if (!s) throw new ErreurService('Votre service n’est pas ouvert : demandez au gestionnaire ou à l’administrateur de l’ouvrir.');
  if (s.statut === 'fin_demandee') {
    throw new ErreurService('Vous avez terminé votre service : plus aucune opération. Annulez la fin de votre service pour continuer, ou attendez la confirmation du gestionnaire.');
  }
  return s;
}

// Opération faite hors ligne (heure de la tablette) : pas avant l'ouverture du service
function verifierHeureDansService(service, date) {
  if (!service || !date) return;
  if (new Date(date).getTime() < new Date(service.ouvert_le).getTime() - TOLERANCE_HEURE_MS) {
    throw new ErreurService('Opération faite avant l’ouverture de votre service : elle ne peut pas être enregistrée.');
  }
}

// État envoyé à la tablette : { actif, soumis, service: { id, statut, ouvert_le, fin_demandee_le } | null }
async function etatPour(user) {
  const soumis = actif() && estSoumis(user);
  if (!soumis) return { actif: actif(), soumis: false, service: null };
  const s = await serviceEnCours(user.id);
  return {
    actif: true,
    soumis: true,
    service: s ? { id: s.id, statut: s.statut, ouvert_le: s.ouvert_le, fin_demandee_le: s.fin_demandee_le } : null,
  };
}

module.exports = {
  ErreurService,
  actif,
  estSoumis,
  serviceEnCours,
  ouvrir,
  demanderFin,
  annulerFin,
  confirmer,
  exigerServiceOuvert,
  verifierHeureDansService,
  etatPour,
};
