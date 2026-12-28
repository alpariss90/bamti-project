// Écran web « Retrait » (stock réel) : remettre les sachets d'un bon à l'usine et enregistrer les retours.
// Secours de l'application de scan (téléphone en panne, pas de réseau) et outil de test.
// Règles : services/stockEau.js (trouverBon, enlever, retourner). Droit : stock.scanner (app.js).
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const sortiesChauffeur = require('../services/sortiesChauffeur');
const { aujourdhui } = require('../services/rapport/periode');

const { MouvementStock, BonEnlevement, User, ChargementRevendeur, SortieChauffeur } = db;
const { peut } = require('../middleware/autorise');

const LIBELLES_ORIGINE = {
  vente: 'Vente',
  commande: 'Commande',
  reservation: 'Réservation',
  ticket: 'Ticket',
  carte_famille: 'Carte famille',
  carte_prepaye: 'Carte client prépayé',
  revendeur: 'Chargement revendeur',
  sortie: 'Sortie chauffeur',
};

// [classe du badge, libellé]
const LIBELLES_STATUT = {
  ouvert: ['primary', 'Ouvert'],
  partiel: ['warning text-dark', 'Partiellement retiré'],
  solde: ['success', 'Entièrement retiré'],
  annule: ['secondary', 'Annulé'],
  cloture: ['dark', 'Clôturé (journée du revendeur ou sortie chauffeur terminée)'],
};

const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

// Retour à la page, sur le bon concerné s'il est connu
function retourPage(req, res, msg, type, code) {
  req.flash('message', { text: msg, type });
  return res.redirect(code ? `/retrait/index?code=${encodeURIComponent(code)}` : '/retrait/index');
}

// Retraits et retours faits aujourd'hui par l'utilisateur connecté (« Mes retraits du jour »)
function mesOperationsDuJour(idUser) {
  const debut = new Date();
  debut.setHours(0, 0, 0, 0);
  return MouvementStock.findAll({
    where: { id_user: idUser, type: { [Op.in]: ['enlevement', 'retour'] }, date_operation: { [Op.gte]: debut } },
    include: [{ model: BonEnlevement, as: 'bon', attributes: ['code', 'beneficiaire', 'origine_type', 'origine_id'] }],
    order: [['date_operation', 'DESC']],
  });
}

// Sorties chauffeur à charger aujourd'hui, ou chargées et pas encore rentrées (même d'un jour passé)
async function sortiesEnCours() {
  const sorties = await SortieChauffeur.findAll({
    where: { [Op.or]: [{ statut: 'autorisee', date_sortie: aujourdhui() }, { statut: 'chargee' }] },
    include: [{ model: BonEnlevement, as: 'bon', attributes: ['code'] }],
    order: [['date_sortie', 'ASC'], ['id', 'ASC']],
  });
  return sorties.filter(s => s.bon);
}

// ── GET /retrait/index[?code=…] : saisie du code, détail du bon, formulaires ──────
exports.index = async (req, res) => {
  const saisie = String(req.query.code || '').trim();
  try {
    let bon = null;
    let mouvements = [];
    let erreur = null;
    let chargementRevendeur = null;
    let sortie = null;
    if (saisie) {
      bon = await stockEau.trouverBon(saisie);
      if (!bon) {
        erreur = 'Bon introuvable. Vérifiez le code.';
      } else {
        // Bon d'un revendeur : il se charge en totalité (page « Revendeurs du jour » ou bouton ici)
        if (bon.origine_type === 'revendeur') chargementRevendeur = await ChargementRevendeur.findByPk(bon.origine_id);
        // Bon d'une sortie chauffeur : chargement en totalité, puis retour (sachets ramenés), ici
        if (bon.origine_type === 'sortie') sortie = await SortieChauffeur.findByPk(bon.origine_id);
        mouvements = await MouvementStock.findAll({
          where: { id_bon: bon.id },
          include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
          order: [['date_operation', 'ASC']],
        });
      }
    }

    res.render('retrait/index', {
      pageTitle: 'Retrait de sachets',
      saisie,
      bon,
      reste: bon ? stockEau.resteBon(bon) : 0,
      mouvements,
      erreur,
      chargementRevendeur,
      peutChargerRevendeur: peut(req, 'journees_revendeur.charger'),
      sortie,
      sortieConsomme: sortie ? sortiesChauffeur.consomme(sortie) : null,
      sortieDuJour: sortie ? String(sortie.date_sortie) === aujourdhui() : false,
      peutChargerSortie: peut(req, 'sorties.charger'),
      peutRetourSortie: peut(req, 'sorties.retour'),
      // Sorties chauffeur à charger aujourd'hui ou en ville (tous jours) : le chauffeur a peut-être perdu son bon
      sortiesEnCours: peut(req, 'sorties.charger') ? await sortiesEnCours() : [],
      uuidSortie: crypto.randomUUID(),
      operations: await mesOperationsDuJour(req.session.user.id),
      // Un identifiant par affichage de formulaire : un double envoi n'est enregistré qu'une fois
      uuidRetrait: crypto.randomUUID(),
      uuidRetour: crypto.randomUUID(),
      LIBELLES_ORIGINE,
      LIBELLES_STATUT,
      formaterCode: stockEau.formaterCode,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Retrait] index :', err);
    req.flash('message', { text: 'Erreur lors du chargement de la page de retrait.', type: 'danger' });
    return res.redirect('/');
  }
};

// Enregistre un retrait ou un retour à partir du formulaire, puis revient sur le bon
async function operation(req, res, { action, message }) {
  const code = String(req.body.code || '');
  const quantite = Number(req.body.quantite);
  try {
    const { bon, dejaEnregistre } = await action({
      code,
      quantite: req.body.quantite,
      motif: req.body.motif,
      id_user: req.session.user.id,
      source: 'web',
      uuid: estUuid(req.body.uuid) ? req.body.uuid : undefined,
    });
    if (dejaEnregistre) {
      return retourPage(req, res, 'Opération déjà enregistrée (formulaire envoyé deux fois) : rien n’a été compté en plus.', 'warning', bon.code);
    }
    return retourPage(req, res, message(fmt(quantite), fmt(stockEau.resteBon(bon))), 'success', bon.code);
  } catch (err) {
    if (err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger', stockEau.normaliserCode(code));
    console.error('[Retrait] opération :', err);
    return retourPage(req, res, 'Erreur lors de l’enregistrement. Rien n’a été modifié.', 'danger', stockEau.normaliserCode(code));
  }
}

// ── POST /retrait/enlever : sachets remis au client ─────────────────────────────
exports.enlever = (req, res) => operation(req, res, {
  action: ({ motif, ...donnees }) => stockEau.enlever(donnees),
  message: (q, reste) => `${q} sachet(s) remis. Reste à retirer sur ce bon : ${reste}.`,
});

// ── POST /retrait/retour : sachets ramenés à l'usine ────────────────────────────
exports.retour = (req, res) => operation(req, res, {
  action: donnees => stockEau.retourner(donnees),
  message: (q, reste) => `Retour de ${q} sachet(s) enregistré : ils sont revenus en stock. Reste à retirer sur ce bon : ${reste}.`,
});
