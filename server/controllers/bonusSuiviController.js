// Suivi des bonus clients (fonctionnalité 6, 2026-12-17) — admin seulement (droit « bonus.suivi »).
//   GET /bonus/detail     : une ligne par bonus (filtres : du, au, utilisateur, origine)
//   GET /bonus/situation  : une ligne par utilisateur sur la période
// « ?imprimer=1 » : la même page en version imprimable (A4, sans menu), impression lancée à l'ouverture.
// Règles de calcul : services/bonusSuivi.js.
const db = require('../models');
const bonusSuivi = require('../services/bonusSuivi');
const { aujourdhui } = require('../services/rapport/periode');

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// Période : du mois en cours par défaut ; du > au → inversées
function periode(query) {
  const au = estDate(query.au) ? query.au : aujourdhui();
  const du = estDate(query.du) ? query.du : `${au.slice(0, 7)}-01`;
  return du <= au ? { du, au } : { du: au, au: du };
}

async function utilisateurs() {
  const users = await db.User.findAll({ attributes: ['id', 'nom', 'login'], order: [['nom', 'ASC']] });
  return users.map(u => ({ id: u.id, nom: u.nom || u.login }));
}

function erreur(req, res, err) {
  console.error('[Bonus] suivi :', err);
  req.flash('message', { text: 'Erreur lors du chargement du suivi des bonus.', type: 'danger' });
  return res.redirect('/');
}

exports.detail = async (req, res) => {
  try {
    const { du, au } = periode(req.query);
    const id_user = Number(req.query.utilisateur) || null;
    const origine = bonusSuivi.ORIGINES[req.query.origine] ? req.query.origine : null;
    const { lignes, total } = await bonusSuivi.detail({ du, au, id_user, origine });
    const users = await utilisateurs();
    const donnees = {
      page: 'detail', lignes, total, ORIGINES: bonusSuivi.ORIGINES,
      filtres: { du, au, utilisateur: id_user || '', origine: origine || '' },
      nomUtilisateur: id_user ? (users.find(u => u.id === id_user) || {}).nom || '' : '',
    };
    if (req.query.imprimer) return res.render('bonus/impression', donnees);
    return res.render('bonus/detail', { ...donnees, utilisateurs: users, pageTitle: 'Détail des bonus', message: req.flash('message')[0] || null });
  } catch (err) {
    return erreur(req, res, err);
  }
};

exports.situation = async (req, res) => {
  try {
    const { du, au } = periode(req.query);
    const { utilisateurs: lignes, total } = await bonusSuivi.situation({ du, au });
    const donnees = { page: 'situation', lignes, total, ORIGINES: bonusSuivi.ORIGINES, filtres: { du, au } };
    if (req.query.imprimer) return res.render('bonus/impression', donnees);
    return res.render('bonus/situation', { ...donnees, pageTitle: 'Bonus par utilisateur', message: req.flash('message')[0] || null });
  } catch (err) {
    return erreur(req, res, err);
  }
};
