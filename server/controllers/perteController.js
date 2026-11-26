// Pertes et casse (stock réel) : sachets perdus ou abîmés, avec motif obligatoire.
// Une perte fait baisser le stock physique (services/stockEau.js, enregistrerPerte).
// Elle n'est jamais effacée : l'admin peut l'annuler (mouvement inverse), elle reste visible « annulée ».
// Droits : stock.perte (saisie), stock.perte.annuler (annulation).
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');

const { MouvementStock, User, sequelize } = db;

// Motifs proposés ; « Autre » exige une précision
const MOTIFS = [
  'Sachets percés / éclatés',
  'Mauvaise soudure',
  'Eau trouble / non conforme',
  'Casse au chargement ou au transport',
  'Autre',
];

const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

// Motif enregistré : « Catégorie — précision » ; la catégorie se retrouve au début du texte
const categorieDe = motif => MOTIFS.find(m => String(motif || '').startsWith(m)) || 'Autre';

function retourPage(req, res, msg, type) {
  req.flash('message', { text: msg, type });
  return res.redirect('/pertes/index');
}

// ── GET /pertes/index[?debut=AAAA-MM-JJ&fin=AAAA-MM-JJ] ──────────────────────────
exports.index = async (req, res) => {
  const jour = aujourdhui();
  const debut = estDate(req.query.debut) ? req.query.debut : `${jour.slice(0, 7)}-01`;
  const fin = estDate(req.query.fin) ? req.query.fin : jour;
  try {
    const mouvements = await MouvementStock.findAll({
      where: {
        type: 'perte',
        date_operation: { [Op.gte]: new Date(`${debut}T00:00:00`), [Op.lt]: new Date(new Date(`${fin}T00:00:00`).getTime() + 86400000) },
      },
      include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
      order: [['date_operation', 'DESC'], ['id', 'DESC']],
    });

    // Annulations (même si elles ont été faites après la période) : { id_perte: annulation }
    const idsPertes = mouvements.filter(m => !m.id_mouvement_annule).map(m => m.id);
    const annulations = idsPertes.length
      ? await MouvementStock.findAll({
        where: { id_mouvement_annule: { [Op.in]: idsPertes } },
        include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
      })
      : [];
    const annulationDe = Object.fromEntries(annulations.map(a => [a.id_mouvement_annule, a]));

    const pertes = mouvements
      .filter(m => !m.id_mouvement_annule)
      .map(m => ({
        id: m.id,
        date_operation: m.date_operation,
        quantite: -m.quantite,
        motif: m.motif,
        categorie: categorieDe(m.motif),
        auteur: m.auteur ? (m.auteur.nom || m.auteur.login) : '-',
        annulation: annulationDe[m.id] ? {
          date_operation: annulationDe[m.id].date_operation,
          auteur: annulationDe[m.id].auteur ? (annulationDe[m.id].auteur.nom || annulationDe[m.id].auteur.login) : '-',
          motif: annulationDe[m.id].motif,
        } : null,
      }));

    // Totaux de la période : pertes non annulées, et par motif
    const valables = pertes.filter(p => !p.annulation);
    const parMotif = MOTIFS
      .map(m => ({ motif: m, quantite: valables.filter(p => p.categorie === m).reduce((s, p) => s + p.quantite, 0) }))
      .filter(l => l.quantite > 0);

    res.render('pertes/index', {
      pageTitle: 'Pertes et casse',
      MOTIFS,
      debut,
      fin,
      pertes,
      total: valables.reduce((s, p) => s + p.quantite, 0),
      parMotif,
      physique: (await stockEau.calculerStocks()).physique,
      uuidPerte: crypto.randomUUID(),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Pertes] index :', err);
    req.flash('message', { text: 'Erreur lors du chargement des pertes.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── POST /pertes/create : quantite, categorie, detail, uuid ─────────────────────
exports.create = async (req, res) => {
  const categorie = String(req.body.categorie || '');
  const detail = String(req.body.detail || '').trim();
  const quantite = Number(req.body.quantite);

  if (!MOTIFS.includes(categorie)) return retourPage(req, res, 'Choisissez le motif de la perte.', 'danger');
  if (categorie === 'Autre' && !detail) return retourPage(req, res, 'Pour le motif « Autre », précisez ce qui s’est passé.', 'danger');
  if (!Number.isInteger(quantite) || quantite <= 0) return retourPage(req, res, 'La quantité perdue doit être un nombre entier positif.', 'danger');

  const uuid = estUuid(req.body.uuid) ? req.body.uuid : undefined;
  try {
    const resultat = await sequelize.transaction(async t => {
      // Formulaire envoyé deux fois : la perte n'est comptée qu'une fois
      if (uuid && await MouvementStock.findOne({ where: { uuid }, transaction: t })) return 'deja';

      // On ne peut pas perdre plus de sachets qu'il n'y en a dans le magasin
      const { physique } = await stockEau.calculerStocks(t);
      if (quantite > physique) {
        throw new stockEau.ErreurStock(`Impossible : le stock physique n’est que de ${fmt(Math.max(physique, 0))} sachet(s). Vérifiez la quantité, ou faites un inventaire.`);
      }

      await stockEau.enregistrerPerte({
        quantite,
        motif: detail ? `${categorie} — ${detail}` : categorie,
        id_user: req.session.user.id,
        source: 'web',
        uuid,
      }, t);
      return 'ok';
    });
    if (resultat === 'deja') return retourPage(req, res, 'Perte déjà enregistrée (formulaire envoyé deux fois) : rien n’a été compté en plus.', 'warning');
    return retourPage(req, res, `Perte de ${fmt(quantite)} sachet(s) enregistrée : le stock physique a baissé d’autant.`, 'success');
  } catch (err) {
    if (err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger');
    console.error('[Pertes] create :', err);
    return retourPage(req, res, 'Erreur lors de l’enregistrement de la perte. Rien n’a été modifié.', 'danger');
  }
};

// ── POST /pertes/annuler/:id : motif (admin) ─────────────────────────────────────
exports.annuler = async (req, res) => {
  try {
    const annulation = await stockEau.annulerPerte({
      id_mouvement: req.params.id,
      motif: req.body.motif,
      id_user: req.session.user.id,
    });
    return retourPage(req, res, `Perte n° ${req.params.id} annulée : ${fmt(annulation.quantite)} sachet(s) remis dans le stock physique.`, 'success');
  } catch (err) {
    if (err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger');
    // Deux annulations simultanées : la clé UNIQUE refuse la seconde
    if (err.name === 'SequelizeUniqueConstraintError') return retourPage(req, res, 'Cette perte a déjà été annulée.', 'danger');
    console.error('[Pertes] annuler :', err);
    return retourPage(req, res, 'Erreur lors de l’annulation de la perte.', 'danger');
  }
};
