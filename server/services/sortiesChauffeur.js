// Sorties chauffeur (décisions du 2026-12-25) : un chauffeur part vendre en ville, sans application.
//
//   1. Autorisation (admin) : quantité, chauffeur, immatriculation (champs libres), PAS de bonus → un bon d'enlèvement
//      (origine « sortie »). Plusieurs sorties par jour, plusieurs chauffeurs : pas de limite.
//   2. Impression du bon à la caisse (fonctionnalité 3).
//   3. Modification de la quantité (admin) tant que ce n'est pas chargé : le MÊME bon, seule sa quantité change.
//      Annulation (admin) tant que ce n'est pas chargé : le bon est annulé.
//   4. Chargement (usine, application ou web en secours) : le bon est retiré EN TOTALITÉ, le jour de la sortie.
//   5. Retour (usine) : les sachets ramenés rentrent en stock, le bon est clôturé (son reste ne compte plus dans
//      le stock engagé). Consommé = chargé − ramené.
//   6. Répartition (admin, gestionnaire ; fonctionnalité 6) : ventes par client sans bon, datées du jour de la
//      sortie ; consommé − vendus − bonus = manque du chauffeur.
//
// Les droits (qui fait quoi) sont vérifiés par les écrans ; ce service reçoit l'utilisateur qui agit.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const { aujourdhui } = require('./rapport/periode');
const STOCK = require('../config/stock');
const { lireBonus } = require('./bonus');
const { montantRecu } = require('./premierPaiement');
const { verifierJourneeNonCloturee } = require('./caisse');

const { sequelize, SortieChauffeur, BonEnlevement } = db;

// Erreur à afficher telle quelle (web ou application)
class ErreurSortie extends Error {}

const STATUTS = {
  autorisee: 'Autorisée (à charger)',
  chargee: 'Chargée (en ville)',
  rentree: 'Rentrée (à répartir)',
  repartie: 'Répartie',
  annulee: 'Annulée',
};

const fmt = n => new Intl.NumberFormat('fr-FR').format(n);
const dateFR = iso => String(iso).slice(0, 10).split('-').reverse().join('/');
const entierPositif = v => String(v ?? '').trim() !== '' && Number.isInteger(Number(v)) && Number(v) > 0;
const entierPositifOuNul = v => String(v ?? '').trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0;

function avecTransaction(transaction, travail) {
  return transaction ? travail(transaction) : sequelize.transaction(t => travail(t));
}

// Sachets consommés en ville (vendus, offerts en bonus ou manquants), connus après le retour
const consomme = sortie => (sortie.ramene === null || sortie.ramene === undefined ? null : Math.max(sortie.quantite - sortie.ramene, 0));

// Nom du chauffeur et immatriculation : obligatoires, espaces superflus retirés
function lireTextes({ chauffeur, immatriculation }) {
  const nom = String(chauffeur ?? '').trim().replace(/\s+/g, ' ');
  const immat = String(immatriculation ?? '').trim().replace(/\s+/g, ' ');
  if (!nom) throw new ErreurSortie('Le nom du chauffeur est obligatoire.');
  if (!immat) throw new ErreurSortie('L’immatriculation du véhicule est obligatoire.');
  if (nom.length > 100) throw new ErreurSortie('Le nom du chauffeur est trop long (100 caractères au plus).');
  if (immat.length > 30) throw new ErreurSortie('L’immatriculation est trop longue (30 caractères au plus).');
  return { chauffeur: nom, immatriculation: immat };
}

function lireQuantite(quantite) {
  if (!entierPositif(quantite)) throw new ErreurSortie('La quantité à sortir doit être un nombre entier de sachets, supérieur à 0.');
  return Number(quantite);
}

// Ce qui est écrit sur le bon : le chauffeur et son véhicule
const beneficiaire = s => `${s.chauffeur} (sortie chauffeur, ${s.immatriculation})`;

// Sortie verrouillée, désignée par son id ou par le code de son bon (scan à l'usine)
async function sortieVerrouillee({ id_sortie, code }, t) {
  let id = Number(id_sortie) || 0;
  if (!id && code) {
    const bon = await stockEau.trouverBon(code, t);
    if (!bon || bon.origine_type !== 'sortie') throw new ErreurSortie('Bon de sortie chauffeur introuvable. Vérifiez le numéro.');
    id = bon.origine_id;
  }
  const sortie = id ? await SortieChauffeur.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE }) : null;
  if (!sortie) throw new ErreurSortie('Sortie chauffeur introuvable.');
  return sortie;
}

// Refus clair quand l'étape demandée ne correspond pas à l'état de la sortie
function verifierStatut(sortie, attendu, action) {
  if (sortie.statut === attendu) return;
  const raisons = {
    autorisee: 'elle n’est pas encore chargée',
    chargee: 'elle est déjà chargée',
    rentree: 'son retour est déjà enregistré',
    repartie: 'elle est déjà répartie',
    annulee: 'elle est annulée',
  };
  const de = /^[aeiouéè]/i.test(action) ? 'd’' : 'de '; // « d’annuler », « de charger »
  throw new ErreurSortie(`Impossible ${de}${action} cette sortie : ${raisons[sortie.statut] || sortie.statut}.`);
}

// =======================
// Autorisation (admin)
// =======================

async function creer({ quantite, chauffeur, immatriculation, id_user }, transaction) {
  if (!STOCK.bonsActifs) {
    throw new ErreurSortie('Les sorties chauffeur fonctionnent avec le nouveau suivi du stock (bons d’enlèvement), pas encore activé.');
  }
  const q = lireQuantite(quantite);
  const textes = lireTextes({ chauffeur, immatriculation });
  return avecTransaction(transaction, async t => {
    const sortie = await SortieChauffeur.create({
      date_sortie: aujourdhui(),
      ...textes,
      quantite: q,
      statut: 'autorisee',
      id_user
    }, { transaction: t });
    const bon = await stockEau.creerBon({
      origine_type: 'sortie',
      origine_id: sortie.id,
      beneficiaire: beneficiaire(sortie),
      quantite: q,
      date: sortie.date_sortie,
      id_user
    }, t);
    await sortie.update({ id_bon: bon.id }, { transaction: t });
    return sortie;
  });
}

// Avant le chargement : quantité (pas assez d'eau à l'usine), chauffeur ou immatriculation. Le bon reste le même.
async function modifier({ id_sortie, quantite, chauffeur, immatriculation }, transaction) {
  const q = lireQuantite(quantite);
  const textes = lireTextes({ chauffeur, immatriculation });
  return avecTransaction(transaction, async t => {
    const sortie = await sortieVerrouillee({ id_sortie }, t);
    verifierStatut(sortie, 'autorisee', 'modifier');
    await sortie.update({ ...textes, quantite: q }, { transaction: t });
    if (sortie.id_bon) {
      await stockEau.modifierQuantiteBon(sortie.id_bon, q, t);
      await BonEnlevement.update({ beneficiaire: beneficiaire(sortie) }, { where: { id: sortie.id_bon }, transaction: t });
    }
    return sortie;
  });
}

// Le chauffeur ne part pas : annulation tant que ce n'est pas chargé ; le bon ne compte plus dans le stock engagé
async function annuler({ id_sortie, motif, id_user }, transaction) {
  return avecTransaction(transaction, async t => {
    const sortie = await sortieVerrouillee({ id_sortie }, t);
    verifierStatut(sortie, 'autorisee', 'annuler');
    if (sortie.id_bon) await stockEau.annulerBon(sortie.id_bon, t);
    await sortie.update({
      statut: 'annulee',
      id_user_annulation: id_user,
      motif_annulation: String(motif || '').trim().slice(0, 255) || null
    }, { transaction: t });
    return sortie;
  });
}

// =======================
// Chargement et retour (usine)
// =======================

// Tout le bon est retiré (l'usine ne charge jamais moins), le jour de la sortie seulement : une sortie d'un jour
// passé se répartirait sur une journée de caisse peut-être déjà clôturée ; l'admin l'annule et en crée une nouvelle.
async function charger({ id_sortie, code, id_user, source = 'web', uuid, date_operation }, transaction) {
  return avecTransaction(transaction, async t => {
    const sortie = await sortieVerrouillee({ id_sortie, code }, t);
    if (sortie.statut === 'chargee') throw new ErreurSortie('Cette sortie a déjà été chargée.');
    verifierStatut(sortie, 'autorisee', 'charger');
    if (String(sortie.date_sortie) !== aujourdhui()) {
      throw new ErreurSortie(`Cette sortie était prévue le ${dateFR(sortie.date_sortie)} : elle ne se charge plus. L’admin doit l’annuler et en créer une nouvelle.`);
    }
    if (sortie.id_bon) {
      await stockEau.enlever({ id_bon: sortie.id_bon, quantite: sortie.quantite, id_user, source, uuid, date_operation, parcoursSortie: true }, t);
    }
    await sortie.update({ statut: 'chargee', id_user_chargement: id_user, date_chargement: new Date() }, { transaction: t });
    return sortie;
  });
}

// Sachets ramenés (0 accepté, au plus le chargé) : ils rentrent en stock, puis le bon est clôturé.
// Possible un autre jour que la sortie (chauffeur rentré après minuit).
async function enregistrerRetour({ id_sortie, code, ramene, commentaire, id_user, source = 'web', uuid, date_operation }, transaction) {
  if (!entierPositifOuNul(ramene)) throw new ErreurSortie('Le nombre de sachets ramenés doit être un nombre entier, 0 ou plus.');
  const q = Number(ramene);
  return avecTransaction(transaction, async t => {
    const sortie = await sortieVerrouillee({ id_sortie, code }, t);
    verifierStatut(sortie, 'chargee', 'enregistrer le retour de');
    if (q > sortie.quantite) {
      throw new ErreurSortie(`Le chauffeur a chargé ${fmt(sortie.quantite)} sachet(s) : il ne peut pas en ramener ${fmt(q)}.`);
    }
    if (sortie.id_bon) {
      if (q > 0) {
        await stockEau.retourner({
          id_bon: sortie.id_bon, quantite: q, id_user, source, uuid, date_operation, parcoursSortie: true,
          motif: `Retour de la sortie chauffeur n° ${sortie.id} (${sortie.chauffeur})`
        }, t);
      }
      await stockEau.cloturerBon(sortie.id_bon, t);
    }
    await sortie.update({
      statut: 'rentree',
      ramene: q,
      commentaire_retour: String(commentaire || '').trim().slice(0, 500) || null,
      id_user_retour: id_user,
      date_retour: new Date()
    }, { transaction: t });
    return sortie;
  });
}

// =======================
// Répartition (admin, gestionnaire) — fonctionnalité 6
// =======================

const PAIEMENTS = ['total', 'echellonner', 'rien'];

// Une ligne saisie → { id_client, quantite, prix_unitaire, bonus, montant, type_paiement, recu } ou ErreurSortie.
// Mêmes règles qu'une vente : bonus (services/bonus.js), montant reçu (services/premierPaiement.js).
async function lireLigne(l, n, t) {
  const titre = `Ligne ${n}`;
  const idClient = Number(l.id_client) || 0;
  const client = idClient ? await db.Client.findByPk(idClient, { attributes: ['id'], transaction: t }) : null;
  if (!client) throw new ErreurSortie(`${titre} : choisissez le client.`);
  if (!entierPositif(l.quantite)) throw new ErreurSortie(`${titre} : la quantité doit être un nombre entier de sachets, supérieur à 0.`);
  const quantite = Number(l.quantite);
  const prix = Number(String(l.prix_unitaire ?? '').replace(',', '.'));
  if (!(prix > 0)) throw new ErreurSortie(`${titre} : saisissez le prix d’un sachet.`);

  const { bonus, erreur } = lireBonus({ quantite, bonus: l.bonus, id_client: idClient });
  if (erreur) throw new ErreurSortie(`${titre} : ${erreur}`);

  const montant = Math.round(quantite * prix * 100) / 100;
  const paiement = PAIEMENTS.includes(l.paiement) ? l.paiement : '';
  if (!paiement) throw new ErreurSortie(`${titre} : indiquez le paiement (payé tout, payé en partie ou pas payé).`);
  let recu = montant;
  let typePaiement = 'total';
  if (paiement === 'rien') {
    recu = 0;
    typePaiement = 'echellonner';
  } else if (paiement === 'echellonner') {
    const r = montantRecu(montant, l.montant_recu);
    if (r.erreur) throw new ErreurSortie(`${titre} : ${r.erreur}`);
    if (r.montant === 0) throw new ErreurSortie(`${titre} : montant reçu à 0 — choisissez « Pas payé ».`);
    recu = r.montant;
    typePaiement = r.type_paiement; // tout payé : la vente passe en « total »
  }
  return { id_client: idClient, quantite, prix_unitaire: prix, bonus, montant, type_paiement: typePaiement, recu };
}

// Les ventes de la sortie (le chauffeur raconte à qui il a vendu), en une seule fois.
// Ventes SANS bon (les sachets sont sortis avec le bon de la sortie), datées du jour de la sortie, au nom de la
// personne qui répartit : les paiements entrent dans SA caisse de ce jour (l'admin ne clôture pas).
// Manque du chauffeur = consommé − vendus − bonus (jamais bloquant) ; répartir plus que le consommé est refusé.
async function repartir({ id_sortie, lignes = [], user }, transaction) {
  if (!user || !user.id) throw new ErreurSortie('Utilisateur inconnu.');
  return avecTransaction(transaction, async t => {
    const sortie = await sortieVerrouillee({ id_sortie }, t);
    verifierStatut(sortie, 'rentree', 'répartir');

    const lues = [];
    for (let i = 0; i < lignes.length; i++) lues.push(await lireLigne(lignes[i], i + 1, t));

    const consommeSortie = consomme(sortie);
    const vendu = lues.reduce((s, l) => s + l.quantite, 0);
    const bonus = lues.reduce((s, l) => s + l.bonus, 0);
    if (vendu + bonus > consommeSortie) {
      throw new ErreurSortie(`Vous répartissez ${fmt(vendu + bonus)} sachets (bonus compris), mais le chauffeur n’en a consommé que ${fmt(consommeSortie)}.`);
    }

    // Journée de caisse déjà clôturée par la personne qui répartit : plus de paiement à cette date
    const encaisse = lues.reduce((s, l) => s + l.recu, 0);
    const refus = await verifierJourneeNonCloturee({ user, date: sortie.date_sortie, montant: encaisse, transaction: t });
    if (refus) throw new ErreurSortie(`${refus} Demandez à l’admin de faire cette répartition.`);

    const observation = `Sortie chauffeur n° ${sortie.id} (${sortie.chauffeur}, ${sortie.immatriculation})`.slice(0, 255);
    for (const l of lues) {
      const vente = await db.Vente.create({
        type_vente: 'livrer',
        quantite: l.quantite,
        bonus: l.bonus,
        bonus_origine: 'sortie', // suivi des bonus : donné par = la personne qui répartit
        prix_unitaire: l.prix_unitaire,
        montant: l.montant,
        id_client: l.id_client,
        type_paiement: l.type_paiement,
        date_vente: sortie.date_sortie,
        livreur: sortie.chauffeur,
        observation,
        user: user.id,
        id_sortie: sortie.id,
      }, { transaction: t });
      // Toujours un paiement, même à 0 F (comme une vente échelonnée sans première tranche : comptée parmi les redevables)
      await db.Paiement.create({ id_vente: vente.id, montant: l.recu, date: sortie.date_sortie, id_user: user.id }, { transaction: t });
    }

    await sortie.update({
      statut: 'repartie',
      vendu,
      bonus,
      manque: consommeSortie - vendu - bonus,
      id_user_repartition: user.id,
      date_repartition: new Date(),
    }, { transaction: t });
    return sortie;
  });
}

// Une vente de la répartition a été annulée (venteController.annuler) : vendu, bonus et manque recalculés
// à partir des ventes qui restent (aucun sachet ne rentre en stock : ils sont partis avec le chauffeur).
async function recalculerRepartition(idSortie, transaction) {
  return avecTransaction(transaction, async t => {
    const sortie = await SortieChauffeur.findByPk(Number(idSortie) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!sortie || sortie.statut !== 'repartie') return sortie;
    const ventes = await db.Vente.findAll({ where: { id_sortie: sortie.id }, attributes: ['quantite', 'bonus'], transaction: t });
    const vendu = ventes.reduce((s, v) => s + Number(v.quantite), 0);
    const bonus = ventes.reduce((s, v) => s + Number(v.bonus || 0), 0);
    await sortie.update({ vendu, bonus, manque: Math.max(consomme(sortie) - vendu - bonus, 0) }, { transaction: t });
    return sortie;
  });
}

// =======================
// Lecture
// =======================

// Sorties d'un jour (toutes, ou celles d'un statut), les plus récentes d'abord, avec leur bon
async function liste({ date, statut } = {}, transaction) {
  const where = {};
  if (date) where.date_sortie = date;
  if (statut) where.statut = Array.isArray(statut) ? { [Op.in]: statut } : statut;
  return SortieChauffeur.findAll({
    where,
    include: [{ model: BonEnlevement, as: 'bon', attributes: ['id', 'code', 'quantite_due', 'quantite_enlevee', 'statut'] }],
    order: [['date_sortie', 'DESC'], ['id', 'DESC']],
    transaction
  });
}

// Historique (fonctionnalité 8) : sorties chargées d'une période (du, au : AAAA-MM-JJ ; chauffeur : partie du nom),
// la plus ancienne d'abord, avec le montant des ventes de la répartition ; puis le total par chauffeur.
// Le chauffeur est un champ libre : regroupé par nom tel qu'il a été tapé (majuscules et espaces ignorés).
// Le manque ne compte que les sorties réparties (avant, il n'est pas encore connu).
async function historique({ du, au, chauffeur = '' }) {
  const where = { date_sortie: { [Op.between]: [du, au] }, statut: { [Op.in]: ['chargee', 'rentree', 'repartie'] } };
  const nom = String(chauffeur || '').trim();
  if (nom) where.chauffeur = { [Op.like]: `%${nom.replace(/[\\%_]/g, c => `\\${c}`)}%` };
  const sorties = await SortieChauffeur.findAll({
    where,
    include: [{ model: BonEnlevement, as: 'bon', attributes: ['code'] }],
    order: [['date_sortie', 'ASC'], ['id', 'ASC']],
  });
  const ids = sorties.map(s => s.id);
  const montants = ids.length
    ? await db.Vente.findAll({
      attributes: ['id_sortie', [db.sequelize.fn('SUM', db.sequelize.col('montant')), 'montant']],
      where: { id_sortie: { [Op.in]: ids } },
      group: ['id_sortie'],
      raw: true,
    })
    : [];
  const montantDe = new Map(montants.map(m => [m.id_sortie, Math.round(Number(m.montant) * 100) / 100]));

  const lignes = sorties.map(s => ({
    id: s.id,
    date: String(s.date_sortie),
    chauffeur: s.chauffeur,
    immatriculation: s.immatriculation,
    code: s.bon ? stockEau.formaterCode(s.bon.code) : '-',
    statut: s.statut,
    statut_libelle: STATUTS[s.statut],
    charge: s.quantite,
    ramene: s.ramene,
    consomme: consomme(s),
    vendu: s.statut === 'repartie' ? s.vendu : null,
    bonus: s.statut === 'repartie' ? s.bonus : null,
    manque: s.statut === 'repartie' ? s.manque : null,
    montant: s.statut === 'repartie' ? (montantDe.get(s.id) || 0) : null,
  }));

  const somme = (liste, champ) => liste.reduce((t, l) => t + (Number(l[champ]) || 0), 0);
  const totaux = liste => ({
    nb: liste.length,
    a_finir: liste.filter(l => l.statut !== 'repartie').length,
    charge: somme(liste, 'charge'),
    ramene: somme(liste, 'ramene'),
    vendu: somme(liste, 'vendu'),
    bonus: somme(liste, 'bonus'),
    manque: somme(liste, 'manque'),
    montant: Math.round(somme(liste, 'montant') * 100) / 100,
  });
  const groupes = new Map();
  for (const l of lignes) {
    const cle = l.chauffeur.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!groupes.has(cle)) groupes.set(cle, { chauffeur: l.chauffeur, lignes: [] });
    groupes.get(cle).lignes.push(l);
  }
  const parChauffeur = [...groupes.values()]
    .map(g => ({ chauffeur: g.chauffeur, ...totaux(g.lignes) }))
    .sort((a, b) => b.manque - a.manque || a.chauffeur.localeCompare(b.chauffeur));
  return { lignes, parChauffeur, total: totaux(lignes) };
}

// Sortie à partir du code de son bon (null si le code ne désigne pas une sortie)
async function trouverParCode(code, transaction) {
  const bon = await stockEau.trouverBon(code, transaction);
  if (!bon || bon.origine_type !== 'sortie') return null;
  return SortieChauffeur.findByPk(bon.origine_id, {
    include: [{ model: BonEnlevement, as: 'bon' }],
    transaction
  });
}

module.exports = {
  ErreurSortie,
  STATUTS,
  consomme,
  creer,
  modifier,
  annuler,
  charger,
  enregistrerRetour,
  repartir,
  recalculerRepartition,
  liste,
  historique,
  trouverParCode,
};
