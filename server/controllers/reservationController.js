const db = require('../models');
const { Reservation, Vente, Paiement, BonEnlevement, sequelize } = db;
const { Op } = require('sequelize');
const { verifierJourneeNonCloturee } = require('../services/caisse');
const { aujourdhui: dateDuJourNiamey } = require('../services/rapport/periode'); // date du jour à Niamey ('AAAA-MM-JJ')
const { enregistrerSortieSachet } = require('./stockSachetController');
const stockEau = require('../services/stockEau');
const STOCK = require('../config/stock');

// Stock d'eau d'une réservation :
//  - avant la bascule (config/stock.js, bonsActifs: false) : les sachets sortent du stock à « Marquer livrée » ;
//  - après la bascule : un bon est créé à la réservation ; seul son retrait (écran « Retrait ») fait sortir
//    les sachets, et « Marquer livrée » est refusé tant que le bon n'est pas entièrement retiré.

// Bon de chaque réservation affichée : { id_reservation: bon }
async function bonsParReservation(reservations) {
  const ids = reservations.map(r => r.id);
  if (!ids.length) return {};
  const bons = await BonEnlevement.findAll({
    where: { origine_type: 'reservation', origine_id: { [Op.in]: ids } },
    attributes: ['id', 'origine_id', 'code', 'quantite_due', 'quantite_enlevee', 'statut'],
    raw: true,
  });
  return Object.fromEntries(bons.map(b => [b.origine_id, b]));
}

// Feuilles de tournée (Étape 3, fonctionnalité 4, après la bascule) : pour chaque réservation affichée, peut-elle
// être cochée ? { id_reservation: { cochable, raison } } ; une réservation part sur une feuille si elle a un bon avec
// un reste et n'est pas déjà sur une feuille non rentrée.
async function etatsTournee(reservations, bons) {
  if (!STOCK.bonsActifs) return {};
  const { tourneesEnCours } = require('./tourneeController');
  const enCours = await tourneesEnCours(Object.values(bons).map(b => b.id));
  const STATUT = { preparee: 'pas encore partie', partie: 'partie' };
  return Object.fromEntries(reservations.map(r => {
    const bon = bons[r.id];
    let raison = '';
    if (r.is_livre) raison = 'Livrée';
    else if (!bon) raison = 'Sans bon d’enlèvement';
    else if (enCours[bon.id]) raison = `Sur la feuille n° ${stockEau.formaterCode(enCours[bon.id].code)} (${STATUT[enCours[bon.id].statut]})`;
    else if (!['ouvert', 'partiel'].includes(bon.statut) || bon.quantite_due - bon.quantite_enlevee <= 0) raison = 'Plus rien à livrer';
    return [r.id, { cochable: !raison, raison }];
  }));
}

// Variables communes des pages avec feuille de tournée
async function varsTournee(req, reservations, bons, avecFeuilles) {
  const tourneeController = require('./tourneeController');
  return {
    bonsActifs: STOCK.bonsActifs,
    etats: await etatsTournee(reservations, bons),
    feuilles: STOCK.bonsActifs && avecFeuilles ? await tourneeController.feuillesDuJour('reservation') : [],
    formaterCode: stockEau.formaterCode,
    peutAnnulerFeuille: require('../middleware/autorise').peut(req, 'tournees.annuler'),
  };
}

function today() {
  return dateDuJourNiamey();
}

function redirectMsg(req, res, type, text, path = '/reservations/index') {
  req.flash('message', JSON.stringify({ type, text }));
  return res.redirect(path);
}

function renderVars(req, extra = {}) {
  return {
    message: (() => {
      const raw = req.flash('message')[0];
      if (!raw) return null;
      try { return JSON.parse(raw); } catch { return { type: 'info', text: raw }; }
    })(),
    error: null,
    warning: null,
    success: null,
    ...extra,
  };
}

// ── GET /reservations/index ────────────────────────────────────────────────────
exports.index = async (req, res) => {
  try {
    const reservations = await Reservation.findAll({
      order: [['createdAt', 'DESC']],
    });
    res.render('reservations/index', renderVars(req, {
      reservations,
      bons: await bonsParReservation(reservations),
      pageTitle: 'Faire une réservation',
    }));
  } catch (err) {
    console.error('[Reservation] index :', err);
    res.render('reservations/index', renderVars(req, {
      reservations: [],
      pageTitle: 'Faire une réservation',
      error: err.message,
    }));
  }
};

// ── POST /reservations/create ──────────────────────────────────────────────────
exports.create = async (req, res) => {
  const { nom_prenom, telephone, adresse, prix_unitaire, qte, date_livraison } = req.body;

  if (!nom_prenom || !qte || !prix_unitaire || !date_livraison) {
    return redirectMsg(req, res, 'danger', 'Tous les champs obligatoires doivent être remplis.');
  }

  const pu     = parseFloat(prix_unitaire);
  const qteInt = parseInt(qte, 10);
  const montant = pu * qteInt;
  const dateVente = today();
  const userId = req.session.user.id;

  // Journée déjà clôturée par l'encaisseur : plus de paiement à cette date (sauf admin, voir services/caisse.js)
  const refus = await verifierJourneeNonCloturee({ user: req.session.user, date: dateVente, montant });
  if (refus) return redirectMsg(req, res, 'danger', refus);

  const t = await sequelize.transaction();
  try {
    // 1. Créer la vente
    const vente = await Vente.create({
      type_vente: 'usine',
      quantite: qteInt,
      observation: 'reservation',
      type_paiement: 'total',
      montant,
      prix_unitaire: pu,
      date_vente: dateVente,
      id_client: 1,
      user: userId,
    }, { transaction: t });

    // 2. Créer le paiement
    await Paiement.create({
      montant,
      date: dateVente,
      id_vente: vente.id,
      id_user: userId,
      observation: 'reservation',
    }, { transaction: t });

    // 3. Créer la réservation
    const reservation = await Reservation.create({
      nom_prenom: nom_prenom.trim(),
      telephone:  telephone?.trim() || null,
      adresse:    adresse?.trim()   || null,
      prix_unitaire: pu,
      qte: qteInt,
      is_livre: false,
      date_livraison,
      nom_livreur: null,
      observation: null,
      id_vente: vente.id,
      user: userId,
    }, { transaction: t });

    // 4. Stock réel : bon d'enlèvement (le livreur le retire à l'usine le jour de la livraison)
    let texteBon = '';
    if (STOCK.bonsActifs) {
      const bon = await stockEau.creerBon({
        origine_type: 'reservation',
        origine_id: reservation.id,
        id_client: 1,
        beneficiaire: nom_prenom.trim(),
        quantite: qteInt,
        id_user: userId,
      }, t);
      texteBon = ` Bon d’enlèvement n° ${stockEau.formaterCode(bon.code)}.`;
    }

    await t.commit();
    return redirectMsg(req, res, 'success', `Réservation créée avec succès pour ${nom_prenom}.${texteBon}`);
  } catch (err) {
    await t.rollback();
    console.error('[Reservation] create :', err);
    return redirectMsg(req, res, 'danger', `Erreur lors de la création : ${err.message}`);
  }
};

// ── POST /reservations/livrer/:id ─────────────────────────────────────────────
exports.livrer = async (req, res) => {
  const { nom_livreur, observation } = req.body;
  if (!nom_livreur?.trim()) {
    return redirectMsg(req, res, 'danger', 'Le nom du livreur est obligatoire.');
  }
  const t = await sequelize.transaction();
  // Refus : rien n'est modifié
  const refuser = async texte => { await t.rollback(); return redirectMsg(req, res, 'danger', texte); };
  try {
    const reservation = await Reservation.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!reservation) return refuser('Réservation introuvable.');
    if (reservation.is_livre) return refuser(`La réservation de ${reservation.nom_prenom} est déjà marquée comme livrée.`);

    // Vente de la réservation annulée (remboursée) : plus rien à livrer
    if (reservation.id_vente && !(await Vente.findByPk(reservation.id_vente, { transaction: t }))) {
      return refuser(`La vente de la réservation de ${reservation.nom_prenom} a été annulée : elle ne peut pas être livrée.`);
    }

    const bon = await BonEnlevement.findOne({
      where: { origine_type: 'reservation', origine_id: reservation.id },
      transaction: t,
    });
    if (bon) {
      // Stock réel : aucun sachet ne sort sans retrait du bon (règle d'or)
      if (bon.statut === 'annule') return refuser(`Le bon de cette réservation est annulé : elle ne peut pas être livrée.`);
      const reste = stockEau.resteBon(bon);
      if (reste > 0) {
        return refuser(`Retirez d’abord les sachets du bon n° ${stockEau.formaterCode(bon.code)} à l’écran « Retrait » (reste ${reste} sachet(s) à retirer).`);
      }
    } else {
      // Ancien système (ou réservation créée avant la bascule) : les sachets sortent du stock à la livraison
      await enregistrerSortieSachet({
        quantite: reservation.qte,
        date: today(),
        motif: `Réservation #${reservation.id}`,
        id_vente: reservation.id_vente,
        createdBy: req.session?.user?.login || null,
      }, t);
    }

    await reservation.update({
      is_livre: true,
      nom_livreur: nom_livreur.trim(),
      observation: observation?.trim() || reservation.observation,
    }, { transaction: t });
    await t.commit();
    return redirectMsg(req, res, 'success', `Réservation de ${reservation.nom_prenom} marquée comme livrée.`);
  } catch (err) {
    await t.rollback();
    console.error('[Reservation] livrer :', err);
    return redirectMsg(req, res, 'danger', `Erreur : ${err.message}`);
  }
};

// ── GET /reservations/jour ────────────────────────────────────────────────────
exports.jour = async (req, res) => {
  try {
    const aujourdhui = today();
    const [duJour, enRetard] = await Promise.all([
      Reservation.findAll({
        where: { date_livraison: aujourdhui },
        order: [['createdAt', 'DESC']],
      }),
      Reservation.findAll({
        where: {
          date_livraison: { [Op.lt]: aujourdhui },
          is_livre: false,
        },
        order: [['date_livraison', 'ASC']],
      }),
    ]);
    const bons = await bonsParReservation([...duJour, ...enRetard]);
    res.render('reservations/jour', renderVars(req, {
      duJour,
      enRetard,
      bons,
      aujourdhui,
      pageTitle: 'Réservations du jour',
      ...(await varsTournee(req, [...duJour, ...enRetard], bons, true)),
    }));
  } catch (err) {
    console.error('[Reservation] jour :', err);
    res.render('reservations/jour', renderVars(req, {
      duJour: [], enRetard: [], aujourdhui: today(),
      bonsActifs: false, etats: {}, feuilles: [],
      pageTitle: 'Réservations du jour',
      error: err.message,
    }));
  }
};

// ── GET /reservations/non-livrees ─────────────────────────────────────────────
exports.nonLivrees = async (req, res) => {
  try {
    const reservations = await Reservation.findAll({
      where: { is_livre: false },
      order: [['date_livraison', 'ASC']],
    });
    const bons = await bonsParReservation(reservations);
    res.render('reservations/non-livrees', renderVars(req, {
      reservations,
      bons,
      pageTitle: 'Réservations non livrées',
      ...(await varsTournee(req, reservations, bons, false)),
    }));
  } catch (err) {
    console.error('[Reservation] non-livrees :', err);
    res.render('reservations/non-livrees', renderVars(req, {
      reservations: [],
      bonsActifs: false, etats: {}, feuilles: [],
      pageTitle: 'Réservations non livrées',
      error: err.message,
    }));
  }
};

// ── GET /reservations/livrees ─────────────────────────────────────────────────
exports.livrees = async (req, res) => {
  try {
    const reservations = await Reservation.findAll({
      where: { is_livre: true },
      order: [['updatedAt', 'DESC']],
    });
    res.render('reservations/livrees', renderVars(req, {
      reservations,
      bons: await bonsParReservation(reservations),
      pageTitle: 'Réservations livrées',
    }));
  } catch (err) {
    console.error('[Reservation] livrees :', err);
    res.render('reservations/livrees', renderVars(req, {
      reservations: [],
      pageTitle: 'Réservations livrées',
      error: err.message,
    }));
  }
};
