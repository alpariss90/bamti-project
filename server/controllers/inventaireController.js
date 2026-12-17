// Inventaire du stock d'eau : comptage à la main comparé au stock physique calculé.
// L'écart (compté − calculé) devient un ajustement : le stock physique devient égal au comptage
// (services/stockEau.js, enregistrerInventaire). Droit : stock.inventaire (admin, gestionnaire).
//
// Saisie en deux temps : A) comptage « à l'aveugle » (le stock calculé n'est pas affiché) ;
// B) confirmation avec l'écart, « Valider » ou « Recompter ».
// Pas d'annulation : en cas d'erreur, on refait un inventaire (le nouveau comptage remet le stock au bon niveau).
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const { aujourdhui, ajouterJours } = require('../services/rapport/periode');
const STOCK = require('../config/stock');

const { Inventaire, User, sequelize } = db;

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

// Nombre de jours entre deux dates 'AAAA-MM-JJ'
function joursEntre(debut, fin) {
  const jour = d => Date.UTC(...String(d).slice(0, 10).split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0)));
  return Math.max(Math.round((jour(fin) - jour(debut)) / 86400000), 0);
}

// Comptage valide : nombre entier positif ou nul (même règle que le service)
function lireComptage(valeur) {
  const brut = String(valeur ?? '').trim().replace(/[\s  ]/g, '');
  const n = Number(brut);
  return brut !== '' && Number.isInteger(n) && n >= 0 ? n : null;
}

function retourPage(req, res, msg, type) {
  req.flash('message', { text: msg, type });
  return res.redirect('/inventaires/index');
}

// Inventaires déjà validés dans cette session (double clic sur « Valider » : un seul enregistrement)
function dejaValide(req, uuid) {
  return Boolean(uuid && (req.session.inventairesValides || []).includes(uuid));
}
function memoriserValide(req, uuid) {
  if (!uuid) return;
  req.session.inventairesValides = [...(req.session.inventairesValides || []), uuid].slice(-20);
}

// Écran de confirmation (étape B)
function afficherConfirmation(res, { stock_compte, stock_calcule, observation, uuid, avertissement = null }) {
  return res.render('inventaires/confirmer', {
    pageTitle: 'Confirmer l’inventaire',
    stock_compte,
    stock_calcule,
    ecart: stock_compte - stock_calcule,
    observation,
    uuid,
    avertissement,
    message: null, // attendu par partials/header.ejs
  });
}

// ── GET /inventaires/index[?debut=…&fin=…] : comptage (étape A) + historique ───────
exports.index = async (req, res) => {
  const jour = aujourdhui();
  const debut = estDate(req.query.debut) ? req.query.debut : ajouterJours(jour, -90);
  const fin = estDate(req.query.fin) ? req.query.fin : jour;
  try {
    const [inventaires, dernier] = await Promise.all([
      Inventaire.findAll({
        where: { date_inventaire: { [Op.between]: [debut, fin] } },
        include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
      }),
      Inventaire.findOne({ order: [['createdAt', 'DESC'], ['id', 'DESC']] }),
    ]);

    const joursDepuis = dernier ? joursEntre(dernier.date_inventaire, jour) : null;
    res.render('inventaires/index', {
      pageTitle: 'Inventaire du stock d’eau',
      debut,
      fin,
      inventaires,
      totalEcarts: inventaires.reduce((s, i) => s + i.ecart, 0),
      dernier,
      joursDepuis,
      enRetard: joursDepuis === null || joursDepuis > STOCK.rappelInventaireJours,
      rappelJours: STOCK.rappelInventaireJours,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Inventaire] index :', err);
    req.flash('message', { text: 'Erreur lors du chargement de l’inventaire.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── POST /inventaires/verifier : stock_compte, observation → confirmation (rien n'est enregistré) ──
exports.verifier = async (req, res) => {
  const stock_compte = lireComptage(req.body.stock_compte);
  if (stock_compte === null) {
    return retourPage(req, res, 'Le nombre de sachets comptés doit être un nombre entier positif ou nul.', 'danger');
  }
  try {
    const { physique } = await stockEau.calculerStocks();
    return afficherConfirmation(res, {
      stock_compte,
      stock_calcule: physique,
      observation: String(req.body.observation || '').trim().slice(0, 500),
      uuid: crypto.randomUUID(),
    });
  } catch (err) {
    console.error('[Inventaire] verifier :', err);
    return retourPage(req, res, 'Erreur lors du calcul du stock.', 'danger');
  }
};

// ── POST /inventaires/valider : stock_compte, stock_calcule (affiché), observation, uuid ──
exports.valider = async (req, res) => {
  const stock_compte = lireComptage(req.body.stock_compte);
  const calculeAffiche = Number(req.body.stock_calcule);
  const observation = String(req.body.observation || '').trim().slice(0, 500);
  const uuid = estUuid(req.body.uuid) ? req.body.uuid : null;

  if (stock_compte === null) {
    return retourPage(req, res, 'Le nombre de sachets comptés doit être un nombre entier positif ou nul.', 'danger');
  }
  if (dejaValide(req, uuid)) {
    return retourPage(req, res, 'Cet inventaire est déjà enregistré (bouton cliqué deux fois) : rien n’a été compté en plus.', 'warning');
  }

  try {
    const resultat = await sequelize.transaction(async t => {
      // Le stock a bougé depuis l'écran de confirmation (retrait, production…) : l'écart affiché n'est plus juste
      const { physique } = await stockEau.calculerStocks(t);
      if (physique !== calculeAffiche) return { change: physique };
      const inventaire = await stockEau.enregistrerInventaire({ stock_compte, observation, id_user: req.session.user.id }, t);
      return { inventaire };
    });

    if (resultat.change !== undefined) {
      return afficherConfirmation(res, {
        stock_compte,
        stock_calcule: resultat.change,
        observation,
        uuid: crypto.randomUUID(),
        avertissement: `Le stock calculé a changé pendant la confirmation (${fmt(calculeAffiche)} → ${fmt(resultat.change)} : un retrait ou une production a eu lieu). Rien n’a été enregistré : vérifiez l’écart ci-dessous, ou recomptez.`,
      });
    }

    memoriserValide(req, uuid);
    const { ecart } = resultat.inventaire;
    const texteEcart = ecart === 0 ? 'aucun écart'
      : ecart < 0 ? `manque de ${fmt(-ecart)} sachet(s)` : `surplus de ${fmt(ecart)} sachet(s)`;
    return retourPage(req, res, `Inventaire enregistré (${texteEcart}) : le stock physique est maintenant de ${fmt(stock_compte)} sachets.`, 'success');
  } catch (err) {
    if (err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger');
    console.error('[Inventaire] valider :', err);
    return retourPage(req, res, 'Erreur lors de l’enregistrement de l’inventaire. Rien n’a été modifié.', 'danger');
  }
};
