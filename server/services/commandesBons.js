// Commandes et bons d'enlèvement (Étape 3, fonctionnalité 2) — après la bascule (config/stock.js, bonsActifs) :
//   - une commande crée son bon dès sa création (elle peut alors partir sur une feuille de tournée) ;
//   - modification ou annulation seulement tant que rien n'est parti (aucun sachet retiré, pas sur une feuille non
//     rentrée) ; la suppression devient une annulation (commande « annulée », bon annulé : la trace reste) ;
//   - validation = « commande terminée » : la vente porte sur le LIVRÉ (retiré du bon, retours de tournée déduits),
//     le reste non livré est abandonné (bon clôturé) ; refusée si une tournée n'est pas rentrée ou si rien n'est livré ;
//     le livreur vient des tournées.
// Une commande sans bon (créée avant la bascule) garde l'ancien fonctionnement ; le script
// scripts/bonsCommandesEnAttente.js leur crée leur bon le jour de la bascule. Décisions du 2026-11-27.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');

const { Commande, Client, BonEnlevement, Tournee, TourneeLigne } = db;

class ErreurCommande extends Error {}

const ACTIVES = ['preparee', 'partie'];

// « Nom Prénom » du client (bénéficiaire affiché au scan)
async function nomClient(idClient, transaction) {
  const c = await Client.findByPk(idClient, { attributes: ['nom', 'prenom'], transaction });
  return c ? `${c.nom || ''} ${c.prenom || ''}`.trim() || null : null;
}

// Date AAAA-MM-JJ à Niamey (date_commande est une date et heure)
const jourNiamey = d =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Niamey', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

const bonDeCommande = (idCommande, transaction, verrou = false) =>
  BonEnlevement.findOne({
    where: { origine_type: 'commande', origine_id: idCommande },
    transaction,
    ...(verrou && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });

async function creerBonCommande(commande, idUser, transaction) {
  return stockEau.creerBon({
    origine_type: 'commande',
    origine_id: commande.id,
    id_client: commande.id_client,
    beneficiaire: await nomClient(commande.id_client, transaction),
    quantite: commande.quantite,
    date: jourNiamey(commande.date_commande),
    id_user: idUser,
  }, transaction);
}

// Lignes de tournée (hors annulées) d'un ou plusieurs bons, avec leur tournée
async function lignesDeTournee(idsBons, transaction) {
  if (!idsBons.length) return [];
  return TourneeLigne.findAll({
    where: { id_bon: { [Op.in]: idsBons } },
    include: [{ model: Tournee, as: 'tournee', where: { statut: { [Op.ne]: 'annulee' } } }],
    order: [['id', 'ASC']],
    transaction,
  });
}

// Livraison d'un bon : livré, tournée non rentrée éventuelle, livreurs des tournées qui ont livré quelque chose
function resumeLivraison(bon, lignes) {
  const active = lignes.find(l => ACTIVES.includes(l.tournee.statut));
  const livreurs = [...new Set(lignes
    .filter(l => l.tournee.statut === 'rentree' && (l.quantite_chargee || 0) > (l.quantite_ramenee || 0))
    .map(l => l.tournee.livreur))];
  return {
    code: bon.code,
    livre: bon.quantite_enlevee,
    bonus: bon.bonus || 0, // bonus clients F4 : sachets offerts portés par le bon (déjà donné = plus de bonus)
    reste: stockEau.resteBon(bon),
    statutBon: bon.statut,
    tourneeActive: active ? { code: active.tournee.code, statut: active.tournee.statut } : null,
    livreurs,
  };
}

async function livraison(bon, transaction) {
  return resumeLivraison(bon, await lignesDeTournee([bon.id], transaction));
}

// Pour la liste des commandes : { id_commande: résumé de livraison } (commandes avec bon seulement)
async function livraisonsDesCommandes(idsCommandes) {
  if (!idsCommandes.length) return {};
  const bons = await BonEnlevement.findAll({ where: { origine_type: 'commande', origine_id: { [Op.in]: idsCommandes } } });
  const lignes = await lignesDeTournee(bons.map(b => b.id));
  return Object.fromEntries(bons.map(b => [b.origine_id, resumeLivraison(b, lignes.filter(l => l.id_bon === b.id))]));
}

const messageFeuille = active =>
  `La commande est sur la feuille de tournée n° ${stockEau.formaterCode(active.code)}`
  + (active.statut === 'partie' ? ' (partie, pas encore rentrée) : enregistrez d’abord son retour.' : ' (pas encore partie) : annulez d’abord cette feuille.');

// Modification ou annulation possibles seulement tant que rien n'est parti
async function verifierModifiable(bon, transaction) {
  if (bon.quantite_enlevee > 0 || bon.statut !== 'ouvert') {
    throw new ErreurCommande('Des sachets de cette commande sont déjà partis : elle ne peut plus être modifiée ni annulée.');
  }
  const { tourneeActive } = await livraison(bon, transaction);
  if (tourneeActive) throw new ErreurCommande(messageFeuille(tourneeActive));
}

// Validation : livré (> 0), aucune tournée en cours ; renvoie { livre, bonus, livreur }
// (bonus clients F4 : « livre » compte aussi les sachets offerts portés par le bon ; le client paie livre − bonus)
async function verifierValidable(bon, transaction) {
  const l = await livraison(bon, transaction);
  if (l.tourneeActive) throw new ErreurCommande(messageFeuille(l.tourneeActive));
  if (l.livre <= 0) {
    throw new ErreurCommande('Rien n’a encore été livré pour cette commande : mettez-la sur une feuille de tournée, ou annulez-la.');
  }
  return { livre: l.livre, bonus: Math.min(l.bonus || 0, l.livre), livreur: l.livreurs.join(' / ').slice(0, 100) || null };
}

// Le jour de la bascule : un bon pour chaque commande « en attente » qui n'en a pas (une seule fois ; relancer ne
// crée rien de plus). Renvoie le nombre de bons créés.
async function creerBonsManquants({ id_user = null } = {}) {
  const commandes = await Commande.findAll({ where: { statut: 'en attente' }, order: [['id', 'ASC']] });
  let crees = 0;
  for (const commande of commandes) {
    await db.sequelize.transaction(async t => {
      if (await bonDeCommande(commande.id, t)) return;
      await creerBonCommande(commande, id_user, t);
      crees++;
    });
  }
  return crees;
}

module.exports = {
  ErreurCommande,
  nomClient,
  bonDeCommande,
  creerBonCommande,
  livraison,
  livraisonsDesCommandes,
  verifierModifiable,
  verifierValidable,
  creerBonsManquants,
};
