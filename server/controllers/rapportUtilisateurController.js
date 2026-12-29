// Rapport journalier d'un utilisateur (fonctionnalité 2, 2026-12-28) : admin seulement.
//   - /rapport-utilisateur/index : choisir une date (aujourd'hui par défaut) et une personne, « Voir le rapport » ;
//   - /rapport-utilisateur/voir?date=&user= : le rapport, page autonome imprimable (PDF par l'impression du navigateur).
// Contenu : services/rapportUtilisateur.js.
const { aujourdhui } = require('../services/rapport/periode');
const rapportUtilisateur = require('../services/rapportUtilisateur');

const PROFIL = { caissier: 'Caissier', gestionnaire: 'Gestionnaire', revendeur: 'Revendeur' };

function retourChoix(req, res, text, query = '') {
  req.flash('message', { text, type: 'danger' });
  return res.redirect(`/rapport-utilisateur/index${query}`);
}

// ── GET /rapport-utilisateur/index[?date=&user=] ─────────────────────────────
exports.index = async (req, res) => {
  try {
    const personnes = await rapportUtilisateur.personnes();
    res.render('rapport_utilisateur/index', {
      pageTitle: 'Rapport journalier d’un utilisateur',
      personnes,
      libelleProfil: PROFIL,
      date: rapportUtilisateur.estDate(req.query.date) ? req.query.date : aujourdhui(),
      idUser: Number(req.query.user) || null,
      aujourdhui: aujourdhui(),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Rapport journalier] page :', err);
    req.flash('message', { text: 'Erreur lors du chargement de la page.', type: 'danger' });
    res.redirect('/');
  }
};

// ── GET /rapport-utilisateur/voir?date=&user= ────────────────────────────────
exports.voir = async (req, res) => {
  const { date } = req.query;
  const idUser = Number(req.query.user) || null;
  const retour = `?date=${encodeURIComponent(date || '')}&user=${idUser || ''}`;
  if (!rapportUtilisateur.estDate(date)) return retourChoix(req, res, 'Choisissez une date.', retour);
  if (date > aujourdhui()) return retourChoix(req, res, 'Cette date est dans le futur : il n’y a rien à rapporter.', retour);
  if (!idUser) return retourChoix(req, res, 'Choisissez une personne.', retour);
  try {
    const r = await rapportUtilisateur.rapport({ idUser, jour: date });
    if (!r) return retourChoix(req, res, 'Cette personne n’a pas de rapport journalier.', retour);
    return res.render('rapport_utilisateur/rapport', {
      ...r, libelleProfil: PROFIL, imprimeLe: new Date(), imprimePar: req.session.user.nom, retour,
    });
  } catch (err) {
    console.error('[Rapport journalier] rapport :', err);
    return retourChoix(req, res, 'Erreur lors de la préparation du rapport.', retour);
  }
};
