// Tickets et bons d'enlèvement (Étape 3, fonctionnalité 8) — après la bascule (config/stock.js, bonsActifs).
// Le ticket : un client appelle le patron, qui l'ouvre (client, quantité, personne envoyée, voiture) ; quand la
// personne arrive, la caissière VÉRIFIE (nom / voiture ; sinon elle refuse et le patron modifie le ticket) et lui
// REMET le bon (fiche avec QR) ; l'usine scanne et retire ; le soir le patron VALIDE (« Effectuer vente »).
// Statuts : NON LIVRE (ouvert) → BON REMIS → LIVRE (bon entièrement retiré, automatique) → VENTE EFFECTUEE ;
// ANNULE (personne n'est venu : le patron annule, le bon est annulé).
//   - modification / annulation seulement tant que rien n'est retiré ;
//   - « Effectuer vente » : vente du RETIRÉ (retours déduits), reste abandonné (bon clôturé), refusée si rien n'est
//     retiré ; ne touche plus au stock (il a baissé au scan de l'usine) ;
//   - un ticket sans bon après la bascule (LIVRE avant la bascule) : vente SANS sortie de stock (ses sachets sont
//     partis avant l'inventaire initial) ;
//   - « Ramener des sachets » (écran du bon de l'application) reste possible tant que la vente n'est pas faite.
// Décisions du 2026-11-27.
const db = require('../models');
const stockEau = require('./stockEau');

const { Ticket, Client, BonEnlevement } = db;

class ErreurTicket extends Error {}

const STATUT = {
  OUVERT: 'NON LIVRE',
  BON_REMIS: 'BON REMIS',
  LIVRE: 'LIVRE',
  VENDU: 'VENTE EFFECTUEE',
  ANNULE: 'ANNULE',
};

const bonDeTicket = (idTicket, transaction, verrou = false) =>
  BonEnlevement.findOne({
    where: { origine_type: 'ticket', origine_id: idTicket },
    transaction,
    ...(verrou && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });

// Nom affiché au scan : client + personne envoyée + voiture (l'usine peut vérifier elle aussi)
async function beneficiaire(ticket, transaction) {
  const c = await Client.findByPk(ticket.id_client, { attributes: ['nom', 'prenom'], transaction });
  const client = c ? `${c.nom || ''} ${c.prenom || ''}`.trim() : 'Client';
  return `${client} — ${ticket.nom_chauffeur}, ${ticket.marque_voiture}`.slice(0, 150);
}

async function creerBonTicket(ticket, idUser, transaction) {
  return stockEau.creerBon({
    origine_type: 'ticket',
    origine_id: ticket.id,
    id_client: ticket.id_client,
    beneficiaire: await beneficiaire(ticket, transaction),
    quantite: ticket.quantite,
    bonus: ticket.bonus || 0, // bonus clients F3 : le bon porte quantité + bonus
    id_user: idUser,
  }, transaction);
}

function verifierModifiable(ticket, bon) {
  if ([STATUT.VENDU, STATUT.ANNULE].includes(ticket.statut)) {
    throw new ErreurTicket('Ce ticket est déjà vendu ou annulé.');
  }
  if (bon.quantite_enlevee > 0 || bon.statut !== 'ouvert') {
    throw new ErreurTicket('Des sachets de ce ticket ont déjà été retirés à l’usine : il ne peut plus être modifié ni annulé.');
  }
}

// Le bon d'un ticket vient de changer (retrait ou retour à l'usine) : « LIVRE » quand il est entièrement retiré,
// « BON REMIS » de nouveau si un retour rouvre un bon soldé (tant que la vente n'est pas faite)
async function majApresMouvement(bon, transaction) {
  if (!bon || bon.origine_type !== 'ticket' || !bon.origine_id) return;
  const ticket = await Ticket.findByPk(bon.origine_id, { transaction });
  if (!ticket || [STATUT.VENDU, STATUT.ANNULE].includes(ticket.statut)) return;
  if (bon.statut === 'solde' && ticket.statut !== STATUT.LIVRE) {
    await ticket.update({ statut: STATUT.LIVRE, date_livraison: new Date() }, { transaction });
  } else if (bon.statut !== 'solde' && ticket.statut === STATUT.LIVRE) {
    await ticket.update({ statut: STATUT.BON_REMIS, date_livraison: null }, { transaction });
  }
}

// Le jour de la bascule : un bon pour chaque ticket « NON LIVRE » qui n'en a pas. Relancer ne crée rien de plus.
async function creerBonsManquants({ id_user = null } = {}) {
  const tickets = await Ticket.findAll({ where: { statut: STATUT.OUVERT }, order: [['id', 'ASC']] });
  let crees = 0;
  for (const ticket of tickets) {
    await db.sequelize.transaction(async t => {
      if (await bonDeTicket(ticket.id, t)) return;
      await creerBonTicket(ticket, id_user, t);
      crees++;
    });
  }
  return crees;
}

module.exports = {
  ErreurTicket,
  STATUT,
  bonDeTicket,
  beneficiaire,
  creerBonTicket,
  verifierModifiable,
  majApresMouvement,
  creerBonsManquants,
};
