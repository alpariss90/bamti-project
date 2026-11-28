// Suivi des tournées sur le web (Étape 3, fonctionnalité 7) : liste (filtres, prévu / chargé / livré / revenu, en
// retard = partie un jour d'avant et pas rentrée), détail (qui et quand, état de chaque commande ou réservation,
// commandes livrées à valider, réimprimer), départ et retour en SECOURS (tablette en panne), mêmes règles que
// l'application (services/tournees.js). Droits : suivi = « tournees.suivi » (admin, gestionnaire, usine) ;
// secours = « tournees.secours » (usine, gestionnaire). Décisions du 2026-11-27.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const tournees = require('../services/tournees');
const { peut } = require('../middleware/autorise');
const { aujourdhui, ajouterJours } = require('../services/rapport/periode');
const { _interne: { detailTournee } } = require('./scanTourneeController');

const { User, Commande, Reservation, Tournee, TourneeLigne } = db;

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const TYPES = ['commande', 'reservation'];
const STATUTS = ['preparee', 'partie', 'rentree', 'annulee'];

function retour(req, res, chemin, text, type) {
  req.flash('message', { text, type });
  return res.redirect(chemin);
}

const enRetard = t => t.statut === 'partie' && String(t.date_tournee) < aujourdhui();

// ── GET /tournees/index : du, au, type, statut ──────────────────────────────────
exports.liste = async (req, res) => {
  try {
    const au = estDate(req.query.au) ? req.query.au : aujourdhui();
    const du = estDate(req.query.du) ? req.query.du : ajouterJours(au, -7);
    const type = TYPES.includes(req.query.type) ? req.query.type : '';
    const statut = STATUTS.includes(req.query.statut) ? req.query.statut : '';
    // Les tournées en retard apparaissent toujours, même hors période
    const where = {
      [Op.or]: [
        { date_tournee: { [Op.between]: [du, au] } },
        { statut: 'partie', date_tournee: { [Op.lt]: aujourdhui() } },
      ],
      ...(type ? { type } : {}),
      ...(statut ? { statut } : {}),
    };
    const liste = await Tournee.findAll({
      where,
      include: [{ model: TourneeLigne, as: 'lignes', attributes: ['quantite_prevue', 'quantite_chargee', 'quantite_ramenee'] }],
      order: [['date_tournee', 'DESC'], ['id', 'DESC']],
    });
    const lignes = liste.map(t => {
      const totaux = tournees.totaux(t);
      return { t, totaux, retard: enRetard(t) };
    });
    const total = lignes.reduce((s, l) => ({
      prevu: s.prevu + l.totaux.prevu, charge: s.charge + l.totaux.charge,
      livre: s.livre + l.totaux.livre, ramene: s.ramene + l.totaux.ramene,
    }), { prevu: 0, charge: 0, livre: 0, ramene: 0 });
    res.render('tournees/index', {
      pageTitle: 'Tournées',
      lignes, total, filtres: { du, au, type, statut },
      formaterCode: stockEau.formaterCode,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Tournées] liste :', err);
    return retour(req, res, '/dashboard/index', 'Erreur lors du chargement des tournées.', 'danger');
  }
};

// État de la commande ou de la réservation de chaque ligne : { id_origine: { etat, aValider, lien } }
async function etatsOrigines(tournee, detail) {
  const ids = detail.lignes.map(l => l.origine_id);
  if (tournee.type === 'commande') {
    const commandes = await Commande.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'statut'] });
    return Object.fromEntries(commandes.map(c => {
      const ligne = detail.lignes.find(l => l.origine_id === c.id);
      if (c.statut === 'livrée') return [c.id, { etat: 'Validée', classe: 'success' }];
      if (c.statut === 'annulée') return [c.id, { etat: 'Annulée', classe: 'danger' }];
      // Commande en attente : à valider si elle a été livrée et si sa tournée est rentrée
      const livree = ligne && ligne.livre > 0 && tournee.statut === 'rentree';
      return [c.id, livree
        ? { etat: 'À valider', classe: 'warning', aValider: true }
        : { etat: ligne && ligne.reste > 0 && tournee.statut === 'rentree' ? `Reste ${ligne.reste} à livrer` : 'En attente', classe: 'secondary' }];
    }));
  }
  const resas = await Reservation.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'is_livre'] });
  return Object.fromEntries(resas.map(r => {
    const ligne = detail.lignes.find(l => l.origine_id === r.id);
    if (r.is_livre) return [r.id, { etat: 'Livrée', classe: 'success' }];
    return [r.id, { etat: ligne && tournee.statut === 'rentree' && ligne.reste > 0 ? `Reste ${ligne.reste} à livrer` : 'Non livrée', classe: 'secondary' }];
  }));
}

async function chargerPourPage(id) {
  const t = await Tournee.findByPk(Number(id) || 0);
  if (!t) return null;
  const tournee = await tournees.trouverTournee(t.code);
  return { brute: t, tournee, detail: await detailTournee(tournee) };
}

// ── GET /tournees/:id ─────────────────────────────────────────────────────────
exports.detail = async (req, res) => {
  try {
    const donnees = await chargerPourPage(req.params.id);
    if (!donnees) return retour(req, res, '/tournees/index', 'Tournée introuvable.', 'danger');
    const { brute, tournee, detail } = donnees;
    const etats = await etatsOrigines(tournee, detail);
    const noms = Object.fromEntries((await User.findAll({
      where: { id: [brute.id_user_creation, brute.id_user_annulation].filter(Boolean) }, attributes: ['id', 'nom', 'login'],
    })).map(u => [u.id, u.nom || u.login]));
    res.render('tournees/detail', {
      pageTitle: `Tournée ${stockEau.formaterCode(brute.code)}`,
      t: brute, d: detail, etats, noms,
      retard: enRetard(brute),
      aValider: Object.values(etats).filter(e => e.aValider).length,
      peutSecours: peut(req, 'tournees.secours'),
      formaterCode: stockEau.formaterCode,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Tournées] detail :', err);
    return retour(req, res, '/tournees/index', 'Erreur lors du chargement de la tournée.', 'danger');
  }
};

// ── GET /tournees/:id/feuille : réimprimer (quel que soit le type) ───────────────
exports.feuille = async (req, res) => {
  const t = await Tournee.findByPk(Number(req.params.id) || 0);
  if (!t) return retour(req, res, '/tournees/index', 'Tournée introuvable.', 'danger');
  return require('./tourneeController').feuille(t.type)(req, res);
};

// Quantités d'un formulaire (« quantites[l12] » ou « ramenes[l12] ») ; champ vide = absent.
// Le « l » devant le numéro de ligne évite que le lecteur de formulaire (qs) en fasse une liste et perde les numéros.
function lireQuantites(objet) {
  return Object.fromEntries(Object.entries(objet || {})
    .filter(([k, v]) => /^l\d+$/.test(k) && String(v ?? '').trim() !== '')
    .map(([k, v]) => [Number(k.slice(1)), v]));
}

// ── POST /tournees/:id/depart (secours) : quantites[id_ligne] ─────────────────────
exports.depart = async (req, res) => {
  const chemin = `/tournees/${Number(req.params.id) || 0}`;
  try {
    const r = await tournees.depart({
      id_tournee: req.params.id, quantites: lireQuantites(req.body.quantites), id_user: req.session.user.id, source: 'web',
    });
    return retour(req, res, chemin, `Départ enregistré (web) : ${tournees.totaux(r.tournee).charge} sachets chargés.`, 'success');
  } catch (err) {
    if (err instanceof tournees.ErreurTournee || err instanceof stockEau.ErreurStock) return retour(req, res, chemin, err.message, 'danger');
    console.error('[Tournées] depart :', err);
    return retour(req, res, chemin, 'Erreur lors du départ.', 'danger');
  }
};

// ── POST /tournees/:id/retour (secours) : ramenes[id_ligne], commentaire ─────────────
exports.retour = async (req, res) => {
  const chemin = `/tournees/${Number(req.params.id) || 0}`;
  try {
    const r = await tournees.retour({
      id_tournee: req.params.id, ramenes: lireQuantites(req.body.ramenes), id_user: req.session.user.id, source: 'web',
      commentaire: req.body.commentaire,
    });
    const tot = tournees.totaux(r.tournee);
    return retour(req, res, chemin, `Retour enregistré (web) : ${tot.livre} sachets livrés, ${tot.ramene} remis en stock.`, 'success');
  } catch (err) {
    if (err instanceof tournees.ErreurTournee || err instanceof stockEau.ErreurStock) return retour(req, res, chemin, err.message, 'danger');
    console.error('[Tournées] retour :', err);
    return retour(req, res, chemin, 'Erreur lors du retour.', 'danger');
  }
};
