/**
 * Controller — Synchronisation données tmp → tables principales
 * Transfère ventes_tmp / paiements_tmp / clients_tmp vers vente / paiement / client
 * pour un revendeur et une date donnés (validation manuelle par l'admin).
 *
 * Ventes   : celles du revendeur datées du jour choisi, pas encore validées.
 * Paiements : ceux du revendeur datés du jour choisi OU AVANT, pas encore validés,
 *             y compris sur une vente validée un jour précédent (versement tardif).
 *             La vente officielle est retrouvée par ventes_tmp.id_vente_officielle.
 */
const db = require('../models');
const {
  Revendeur, User,
  ClientTmp, VenteTmp, PaiementTmp,
  Client, Vente, Paiement,
  ClientClientTmp,
  JourneeRevendeur,
  sequelize
} = db;
const { Op, QueryTypes } = require('sequelize');
const { aujourdhui } = require('../services/rapport/periode'); // date du jour à Niamey ('AAAA-MM-JJ')
const { validerVentesRevendeur } = require('../services/validationRevendeur');
const { peut } = require('../middleware/autorise');

// Écart toléré sur les montants (arrondis des FLOAT)
const TOLERANCE = 0.01;

function chargerRevendeurs() {
  return Revendeur.findAll({
    where: { deletedAt: null },
    include: [{ model: User, as: 'user', attributes: ['id', 'nom'] }],
    order: [['nom', 'ASC']]
  });
}

// Éléments pas encore validés, par revendeur et par jour (ventes : date de vente ; paiements : date du versement)
async function chargerEnAttente(revendeurs) {
  const lignes = await sequelize.query(
    `SELECT t.user, t.jour, SUM(t.nb_ventes) AS nb_ventes, SUM(t.nb_paiements) AS nb_paiements
     FROM (
       SELECT vt.user, vt.date_vente AS jour, COUNT(*) AS nb_ventes, 0 AS nb_paiements
       FROM ventes_tmp vt
       WHERE vt.is_sync = 0
       GROUP BY vt.user, vt.date_vente
       UNION ALL
       SELECT vt.user, pt.date AS jour, 0 AS nb_ventes, COUNT(*) AS nb_paiements
       FROM paiements_tmp pt
       JOIN ventes_tmp vt ON vt.id = pt.id_vente
       WHERE pt.is_sync = 0
       GROUP BY vt.user, pt.date
     ) t
     GROUP BY t.user, t.jour
     ORDER BY t.jour ASC, t.user ASC`,
    { type: QueryTypes.SELECT }
  );

  const revendeurParUser = new Map(revendeurs.map(r => [r.id_user, r]));
  return lignes.map(l => {
    const rev = revendeurParUser.get(l.user);
    return {
      id_revendeur: rev ? rev.id : null,
      revendeur: rev ? `${rev.prenom} ${rev.nom}` : `Utilisateur #${l.user}`,
      jour: typeof l.jour === 'string' ? l.jour.slice(0, 10) : new Date(l.jour).toISOString().slice(0, 10),
      nb_ventes: Number(l.nb_ventes) || 0,
      nb_paiements: Number(l.nb_paiements) || 0
    };
  });
}

// Page « Suivi des revendeurs » (Étape 1 bis, F9) : les journées (chiffres, remise, retour) ; et, pour l'admin,
// le rattrapage des ANCIENNES données (ventes envoyées avant la journée du revendeur : aucune journée à leur date).
// Depuis la journée du revendeur, les ventes sont validées automatiquement à la clôture.
async function afficherPage(req, res, { result = null, error = null } = {}) {
  const suivi = require('./suiviRevendeurController');
  const { du, au } = suivi.periode(req, 6);
  const idRevendeur = Number(req.query.revendeur) || null;
  const revendeurs = await chargerRevendeurs();
  const [lignes, listeRevendeurs, enAttente] = await Promise.all([
    suivi.lignesSuivi({ du, au, idRevendeur }),
    suivi.revendeursActifs(),
    chargerEnAttente(revendeurs),
  ]);
  // Anciennes données : en attente ET sans journée revendeur à cette date
  const journees = await JourneeRevendeur.findAll({ attributes: ['id_user', 'date_journee'], raw: true });
  const avecJournee = new Set(journees.map(j => `${j.id_user}|${String(j.date_journee).slice(0, 10)}`));
  const userParRevendeur = new Map(revendeurs.map(r => [r.id, r.id_user]));
  const anciennes = enAttente.filter(l => !avecJournee.has(`${userParRevendeur.get(l.id_revendeur)}|${l.jour}`));

  res.render('revendeurs/suivi', {
    filtre: { du, au, revendeur: idRevendeur },
    lignes,
    listeRevendeurs,
    anciennes,
    peutRattraper: peut(req, 'revendeurs.rattrapage'),
    result,
    // « erreur » et non « error » : partials/header.ejs utilise déjà « error » pour une liste de messages
    erreur: error,
    message: null,
    pageTitle: 'Suivi des revendeurs'
  });
}

// GET /revendeurs/sync
exports.showForm = async (req, res) => {
  try {
    await afficherPage(req, res);
  } catch (err) {
    console.error('[SyncForm]', err);
    req.flash('message', { text: 'Erreur serveur.', type: 'danger' });
    res.redirect('/revendeurs/index');
  }
};

// POST /revendeurs/sync
exports.syncData = async (req, res) => {
  const { id_revendeur, date_sync } = req.body;

  if (!id_revendeur || !date_sync) {
    return afficherPage(req, res, { error: 'Veuillez sélectionner un revendeur et une date.' });
  }

  const t = await sequelize.transaction();

  try {
    const rev = await Revendeur.findByPk(id_revendeur, {
      include: [{ model: User, as: 'user', attributes: ['id', 'nom'] }]
    });
    if (!rev) {
      await t.rollback();
      return afficherPage(req, res, { error: 'Revendeur introuvable.' });
    }

    // Une date qui a une journée revendeur : ses ventes sont validées à la clôture, jamais à la main
    // (une validation manuelle après la clôture changerait l'argent d'une journée déjà remise)
    const journee = await JourneeRevendeur.findOne({ where: { id_user: rev.id_user, date_journee: date_sync }, transaction: t });
    if (journee) {
      await t.rollback();
      return afficherPage(req, res, { error: 'Cette date a une journée revendeur : ses ventes sont validées automatiquement à la clôture, pas à la main.' });
    }

    // Validation (règles communes avec la clôture de la journée du revendeur : services/validationRevendeur.js)
    const r = await validerVentesRevendeur({ id_user: rev.id_user, date: date_sync, transaction: t });
    if (r.rien) {
      await t.rollback();
      return afficherPage(req, res, {
        result: { clients: 0, ventes: 0, paiements: 0, message: 'Aucune donnée à synchroniser pour cette date.' }
      });
    }
    const clientsSynced = r.clients;
    const ventesSynced = r.ventes;
    const paiementsSynced = r.paiements;
    const paiementsEnAttente = r.paiementsEnAttente;

    await t.commit();

    return afficherPage(req, res, {
      result: {
        clients: clientsSynced,
        ventes: ventesSynced,
        paiements: paiementsSynced,
        paiementsEnAttente,
        revendeur: `${rev.prenom} ${rev.nom}`,
        date: date_sync,
        message: null
      }
    });
  } catch (err) {
    await t.rollback();
    console.error('[SyncData]', err);
    return afficherPage(req, res, { error: `Erreur lors de la synchronisation : ${err.message}` });
  }
};
