// Tournées de livraison (Étape 3, fonctionnalité 1) : une feuille imprimée regroupe des bons de commandes ou de
// réservations ; le livreur part avec, et revient avec ce qui n'a pas été livré.
//   1. Préparée : la feuille est imprimée ; chaque ligne prévoit le RESTE de son bon ; rien ne bouge dans le stock.
//   2. Partie : chargement ; chaque bon est retiré (mouvement « enlèvement » rattaché à la tournée). Par défaut tout
//      le prévu ; une ligne peut être baissée ou mise à 0, jamais au-delà du reste du bon.
//   3. Rentrée : ce qui revient, ligne par ligne, rentre en stock (mouvement « retour »). Livré = chargé − ramené.
//      Un bon livré en entier est soldé ; sinon il reste ouvert et peut repartir sur une autre feuille.
//   4. Annulée : seulement tant qu'elle est préparée (aucun sachet n'est sorti).
// Un bon n'est jamais sur deux tournées non rentrées à la fois. Départ et retour : un numéro d'opération (uuid) ;
// un double envoi ne charge ni ne ramène deux fois. Décisions du 2026-11-27 (PROMPT_00.md, Étape 3).
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const { aujourdhui } = require('./rapport/periode');

const { sequelize, Tournee, TourneeLigne, BonEnlevement, Reservation, Commande } = db;

class ErreurTournee extends Error {}

const TYPES = ['commande', 'reservation'];
const LIBELLE_TYPE = { commande: 'commande', reservation: 'réservation' };
const ACTIVES = ['preparee', 'partie'];
const STATUTS_LIVRABLES = ['ouvert', 'partiel'];

const fmt = n => new Intl.NumberFormat('fr-FR').format(n);
const entierPositifOuNul = v =>
  v !== undefined && v !== null && String(v).trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0;
const avecTransaction = (transaction, travail) =>
  (transaction ? travail(transaction) : sequelize.transaction(t => travail(t)));

// Reste livrable d'un bon (un bon annulé ou clôturé n'a plus rien à livrer)
const resteLivrable = bon => (STATUTS_LIVRABLES.includes(bon.statut) ? stockEau.resteBon(bon) : 0);
const nomBon = bon => `${stockEau.formaterCode(bon.code)}${bon.beneficiaire ? ` (${bon.beneficiaire})` : ''}`;

function lireLivreur(livreur) {
  const l = String(livreur || '').trim().slice(0, 100);
  if (!l) throw new ErreurTournee('Indiquez le nom du livreur.');
  return l;
}

// { id_bon: tournée non rentrée qui le contient }
async function tourneesActivesDesBons(idsBons, t) {
  idsBons = (idsBons || []).filter(Boolean);
  if (!idsBons.length) return {};
  const lignes = await TourneeLigne.findAll({
    where: { id_bon: { [Op.in]: idsBons } },
    include: [{ model: Tournee, as: 'tournee', where: { statut: { [Op.in]: ACTIVES } }, attributes: ['id', 'code', 'statut'] }],
    transaction: t,
  });
  return Object.fromEntries(lignes.map(l => [l.id_bon, l.tournee]));
}

// Bons de commandes prises en charge par un revendeur (il les livre avec ses sachets) : { id_bon: true }
async function bonsPrisParRevendeur(bons, t) {
  const deCommandes = bons.filter(b => b.origine_type === 'commande' && b.origine_id);
  if (!deCommandes.length) return {};
  const prises = await Commande.findAll({
    where: { id: { [Op.in]: deCommandes.map(b => b.origine_id) }, statut: 'en attente', id_revendeur_prise: { [Op.ne]: null } },
    attributes: ['id'],
    transaction: t,
  });
  const ids = new Set(prises.map(c => c.id));
  return Object.fromEntries(deCommandes.filter(b => ids.has(b.origine_id)).map(b => [b.id, true]));
}

// Bons qu'on peut mettre sur une nouvelle feuille : du bon type, encore quelque chose à livrer, sur aucune tournée
// non rentrée (pour les feuilles « Commandes du jour » et « Réservations », fonctionnalités 3 et 4)
async function bonsDisponibles(type, transaction) {
  if (!TYPES.includes(type)) throw new ErreurTournee('Type de tournée inconnu.');
  const bons = await BonEnlevement.findAll({
    where: { origine_type: type, statut: { [Op.in]: STATUTS_LIVRABLES } },
    order: [['date_bon', 'ASC'], ['id', 'ASC']],
    transaction,
  });
  const occupes = await tourneesActivesDesBons(bons.map(b => b.id), transaction);
  const prises = await bonsPrisParRevendeur(bons, transaction);
  return bons.filter(b => resteLivrable(b) > 0 && !occupes[b.id] && !prises[b.id]);
}

// Tournée avec ses lignes et leurs bons ; verrouillée si demandé
async function chargerTournee({ id_tournee, code }, t, { verrou = false } = {}) {
  const where = id_tournee ? { id: Number(id_tournee) || 0 } : { code: stockEau.normaliserCode(code) };
  if (!id_tournee && !code) throw new ErreurTournee('Tournée introuvable.');
  const tournee = await Tournee.findOne({ where, transaction: t, ...(verrou ? { lock: t.LOCK.UPDATE } : {}) });
  if (!tournee) throw new ErreurTournee('Tournée introuvable. Vérifiez le numéro de la feuille.');
  tournee.lignes = await TourneeLigne.findAll({
    where: { id_tournee: tournee.id },
    include: [{ model: BonEnlevement, as: 'bon' }],
    order: [['id', 'ASC']],
    transaction: t,
  });
  return tournee;
}

const trouverTournee = (code, transaction) => avecTransaction(transaction, t => chargerTournee({ code }, t));

// ── Création (impression de la feuille) ───────────────────────────────────────
async function creerTournee({ type, ids_bons, livreur, immatriculation, date_tournee, id_user }, transaction) {
  if (!TYPES.includes(type)) throw new ErreurTournee('Type de tournée inconnu (commande ou réservation).');
  const nomLivreur = lireLivreur(livreur);
  const ids = [...new Set((ids_bons || []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new ErreurTournee('Choisissez au moins un bon à livrer.');

  return avecTransaction(transaction, async t => {
    // Verrou : deux feuilles imprimées en même temps ne prennent pas le même bon
    const bons = await BonEnlevement.findAll({ where: { id: { [Op.in]: ids } }, transaction: t, lock: t.LOCK.UPDATE });
    if (bons.length !== ids.length) throw new ErreurTournee('Un des bons est introuvable.');
    const occupes = await tourneesActivesDesBons(ids, t);
    const prises = await bonsPrisParRevendeur(bons, t);
    for (const bon of bons) {
      if (prises[bon.id]) {
        throw new ErreurTournee(`La commande du bon ${nomBon(bon)} est prise en charge par un revendeur : elle ne peut pas partir dans une tournée.`);
      }
      if (bon.origine_type !== type) {
        throw new ErreurTournee(`Le bon ${nomBon(bon)} n'est pas un bon de ${LIBELLE_TYPE[type]}.`);
      }
      if (resteLivrable(bon) <= 0) throw new ErreurTournee(`Le bon ${nomBon(bon)} n'a plus rien à livrer.`);
      if (occupes[bon.id]) {
        throw new ErreurTournee(
          `Le bon ${nomBon(bon)} est déjà sur la feuille n° ${stockEau.formaterCode(occupes[bon.id].code)} (pas encore rentrée).`,
        );
      }
    }
    const tournee = await Tournee.create({
      code: await stockEau.genererCode(t),
      type,
      date_tournee: date_tournee || aujourdhui(),
      livreur: nomLivreur,
      immatriculation: String(immatriculation || '').trim().slice(0, 30) || null,
      statut: 'preparee',
      id_user_creation: id_user || null,
    }, { transaction: t });
    const parId = Object.fromEntries(bons.map(b => [b.id, b]));
    for (const id of ids) {
      await TourneeLigne.create({ id_tournee: tournee.id, id_bon: id, quantite_prevue: resteLivrable(parId[id]) }, { transaction: t });
    }
    return chargerTournee({ id_tournee: tournee.id }, t);
  });
}

function verifierStatut(tournee, attendu) {
  if (tournee.statut === attendu) return;
  const messages = {
    preparee: 'Cette tournée n’est pas encore partie.',
    partie: 'Cette tournée est déjà partie.',
    rentree: 'Cette tournée est déjà rentrée.',
    annulee: 'Cette tournée a été annulée.',
  };
  throw new ErreurTournee(messages[tournee.statut] || 'Opération impossible pour cette tournée.');
}

// Livreur modifiable jusqu'au départ
async function modifierLivreur({ id_tournee, livreur }, transaction) {
  const nom = lireLivreur(livreur);
  return avecTransaction(transaction, async t => {
    const tournee = await chargerTournee({ id_tournee }, t, { verrou: true });
    verifierStatut(tournee, 'preparee');
    await tournee.update({ livreur: nom }, { transaction: t });
    return tournee;
  });
}

// Annulation : seulement préparée (aucun sachet sorti) ; motif obligatoire ; les bons redeviennent disponibles
async function annulerTournee({ id_tournee, motif, id_user }, transaction) {
  const m = String(motif || '').trim().slice(0, 255);
  if (!m) throw new ErreurTournee('Indiquez le motif de l’annulation.');
  return avecTransaction(transaction, async t => {
    const tournee = await chargerTournee({ id_tournee }, t, { verrou: true });
    if (tournee.statut === 'partie') {
      throw new ErreurTournee('Cette tournée est partie : les sachets sont sortis. Enregistrez son retour au lieu de l’annuler.');
    }
    verifierStatut(tournee, 'preparee');
    await tournee.update({ statut: 'annulee', motif_annulation: m, id_user_annulation: id_user || null }, { transaction: t });
    return tournee;
  });
}

// ── Départ (chargement) ────────────────────────────────────────────────────────
// quantites : { id_ligne: quantité chargée } ; ligne absente = tout le prévu (dans la limite du reste du bon)
async function depart({ id_tournee, code, quantites = {}, id_user, source = 'web', uuid, date_operation }, transaction) {
  return avecTransaction(transaction, async t => {
    if (uuid) {
      const deja = await Tournee.findOne({ where: { uuid_depart: uuid }, transaction: t });
      if (deja) return { tournee: await chargerTournee({ id_tournee: deja.id }, t), dejaEnregistre: true };
    }
    const tournee = await chargerTournee({ id_tournee, code }, t, { verrou: true });
    verifierStatut(tournee, 'preparee');

    const charges = [];
    for (const ligne of tournee.lignes) {
      const bon = await BonEnlevement.findByPk(ligne.id_bon, { transaction: t, lock: t.LOCK.UPDATE });
      const reste = resteLivrable(bon);
      const saisi = quantites[ligne.id];
      const q = saisi === undefined ? Math.min(ligne.quantite_prevue, reste) : saisi;
      if (!entierPositifOuNul(q)) throw new ErreurTournee(`Bon ${nomBon(bon)} : tapez un nombre entier de sachets (0 si rien).`);
      if (Number(q) > reste) {
        throw new ErreurTournee(`Bon ${nomBon(bon)} : il ne reste que ${fmt(reste)} sachet(s) à livrer.`);
      }
      charges.push({ ligne, bon, q: Number(q) });
    }
    if (!charges.some(c => c.q > 0)) throw new ErreurTournee('Rien à charger : toutes les lignes sont à 0.');

    const quand = date_operation ? new Date(date_operation) : new Date();
    for (const { ligne, bon, q } of charges) {
      if (q > 0) {
        await stockEau.enlever({ id_bon: bon.id, quantite: q, id_user, source, id_tournee: tournee.id, date_operation: quand }, t);
      }
      await ligne.update({ quantite_chargee: q }, { transaction: t });
    }
    await tournee.update({
      statut: 'partie', id_user_depart: id_user || null, date_depart: quand, uuid_depart: uuid || null,
    }, { transaction: t });
    return { tournee: await chargerTournee({ id_tournee: tournee.id }, t), dejaEnregistre: false };
  });
}

// ── Retour ───────────────────────────────────────────────────────────────────
// ramenes : { id_ligne: quantité revenue } — obligatoire pour chaque ligne chargée (0 si tout est livré)
async function retour({ id_tournee, code, ramenes = {}, id_user, source = 'web', uuid, date_operation, commentaire }, transaction) {
  return avecTransaction(transaction, async t => {
    if (uuid) {
      const deja = await Tournee.findOne({ where: { uuid_retour: uuid }, transaction: t });
      if (deja) return { tournee: await chargerTournee({ id_tournee: deja.id }, t), dejaEnregistre: true };
    }
    const tournee = await chargerTournee({ id_tournee, code }, t, { verrou: true });
    verifierStatut(tournee, 'partie');

    const retours = [];
    for (const ligne of tournee.lignes) {
      const charge = ligne.quantite_chargee || 0;
      const saisi = ramenes[ligne.id];
      if (charge === 0) {
        retours.push({ ligne, r: 0 });
        continue;
      }
      if (!entierPositifOuNul(saisi)) {
        throw new ErreurTournee(`Bon ${nomBon(ligne.bon)} : indiquez ce qui revient (0 si tout est livré).`);
      }
      if (Number(saisi) > charge) {
        throw new ErreurTournee(`Bon ${nomBon(ligne.bon)} : ${fmt(Number(saisi))} ramené(s) pour ${fmt(charge)} chargé(s).`);
      }
      retours.push({ ligne, r: Number(saisi) });
    }

    const quand = date_operation ? new Date(date_operation) : new Date();
    for (const { ligne, r } of retours) {
      if (r > 0) {
        await stockEau.retourner({
          id_bon: ligne.id_bon, quantite: r, id_user, source, id_tournee: tournee.id, date_operation: quand,
          motif: `Retour de la tournée n° ${stockEau.formaterCode(tournee.code)}`,
        }, t);
      }
      await ligne.update({ quantite_ramenee: r }, { transaction: t });
    }
    await tournee.update({
      statut: 'rentree', id_user_retour: id_user || null, date_retour: quand, uuid_retour: uuid || null,
      commentaire_retour: String(commentaire || '').trim().slice(0, 500) || null,
    }, { transaction: t });

    // Réservation livrée EN ENTIER : marquée « livrée » automatiquement, avec le livreur de la feuille (Étape 3 F4).
    // Livrée en partie : elle reste non livrée avec son reste (elle peut repartir sur une autre feuille).
    if (tournee.type === 'reservation') {
      for (const { ligne } of retours) {
        const bon = await BonEnlevement.findByPk(ligne.id_bon, { transaction: t });
        if (bon && bon.origine_id && bon.statut === 'solde') {
          await Reservation.update(
            { is_livre: true, nom_livreur: tournee.livreur },
            { where: { id: bon.origine_id, is_livre: false }, transaction: t },
          );
        }
      }
    }
    return { tournee: await chargerTournee({ id_tournee: tournee.id }, t), dejaEnregistre: false };
  });
}

// Totaux d'une tournée chargée avec ses lignes : prévu, chargé, ramené, livré (= chargé − ramené)
function totaux(tournee) {
  const s = { lignes: tournee.lignes.length, prevu: 0, charge: 0, ramene: 0, livre: 0 };
  for (const l of tournee.lignes) {
    s.prevu += l.quantite_prevue;
    s.charge += l.quantite_chargee || 0;
    s.ramene += l.quantite_ramenee || 0;
  }
  s.livre = s.charge - s.ramene;
  return s;
}

module.exports = {
  ErreurTournee,
  TYPES,
  bonsDisponibles,
  tourneesActivesDesBons,
  bonsPrisParRevendeur,
  creerTournee,
  trouverTournee,
  modifierLivreur,
  annulerTournee,
  depart,
  retour,
  totaux,
};
