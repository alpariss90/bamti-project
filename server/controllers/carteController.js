// Cartes à code-barres : impression (une ou plusieurs cartes) et remplacement (règles : services/cartes.js)
const db = require('../models');
const cartes = require('../services/cartes');
const { peut } = require('../middleware/autorise');
const CARTE = require('../config/carte');

const { sequelize } = db;

// Page d'où l'on vient, selon le type de carte
const RETOUR = { client: '/personnes/index', famille: '/membres/index' };

function redirectWithMessage(req, res, msg, type, path) {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

// Cartes famille : réservées à l'admin (droit 'membres'), en plus du droit 'cartes' vérifié dans app.js
function droitRefuse(req, type) {
  return type === 'famille' && !peut(req, 'membres');
}

// ── POST /cartes/imprimer : type + ids → document à imprimer (cartes créées si besoin) ───────
exports.imprimer = async (req, res) => {
  const type = req.body.type;
  const retour = RETOUR[type] || '/personnes/index';
  if (droitRefuse(req, type)) {
    return redirectWithMessage(req, res, 'Accès refusé. Vous n’avez pas les droits nécessaires.', 'danger', '/dashboard/index');
  }

  try {
    const liste = await sequelize.transaction(t => cartes.cartesAImprimer({
      type, ids: req.body.ids, idUser: req.session.user.id, transaction: t,
    }));

    res.render('cartes/impression', {
      pageTitle: liste.length > 1 ? `Cartes (${liste.length})` : `Carte de ${liste[0].nom}`,
      entreprise: CARTE.entreprise,
      modele: CARTE.modeles[type],
      type,
      cartes: liste.map(l => ({
        numero: l.carte.numero,
        nom: l.nom,
        nouvelle: l.nouvelle,
        codeBarres: cartes.codeBarresSVG(l.carte.numero),
      })),
    });
  } catch (err) {
    if (err instanceof cartes.ErreurCarte) return redirectWithMessage(req, res, err.message, 'danger', retour);
    console.error('[Cartes] imprimer :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la préparation des cartes.', 'danger', retour);
  }
};

// ── POST /cartes/remplacer : carte perdue ou abîmée ─────────────────────────────
exports.remplacer = async (req, res) => {
  const { type, id, motif } = req.body;
  const retour = RETOUR[type] || '/personnes/index';
  if (droitRefuse(req, type)) {
    return redirectWithMessage(req, res, 'Accès refusé. Vous n’avez pas les droits nécessaires.', 'danger', '/dashboard/index');
  }

  try {
    const { ancienne, nouvelle, titulaire } = await sequelize.transaction(t => cartes.remplacerCarte({
      type, id, motif, idUser: req.session.user.id, transaction: t,
    }));
    return redirectWithMessage(req, res,
      `Carte n° ${ancienne.numero} désactivée. Nouvelle carte n° ${nouvelle.numero} pour ${cartes.nomComplet(titulaire)} : imprimez-la.`,
      'success', retour);
  } catch (err) {
    if (err instanceof cartes.ErreurCarte) return redirectWithMessage(req, res, err.message, 'danger', retour);
    console.error('[Cartes] remplacer :', err);
    return redirectWithMessage(req, res, 'Erreur lors du remplacement de la carte.', 'danger', retour);
  }
};
