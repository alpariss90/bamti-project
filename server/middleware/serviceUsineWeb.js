// Services de l'usine (2026-12-12) : sur le web, une action (POST) d'une personne du profil « usine » exige son
// service ouvert (règles : services/serviceUsine.js ; interrupteur : config/usine.js). Libres : connexion,
// déconnexion, mot de passe. La consultation (GET) reste possible. Le profil gestionnaire n'est pas concerné.
const serviceUsine = require('../services/serviceUsine');

const LIBRES = ['/login', '/logout', '/mdp/'];

module.exports = async function serviceUsineWeb(req, res, next) {
  const user = req.session && req.session.user;
  if (req.method !== 'POST' || !serviceUsine.actif() || !serviceUsine.estSoumis(user)) return next();
  if (LIBRES.some(p => req.path.startsWith(p))) return next();
  try {
    await serviceUsine.exigerServiceOuvert(user);
    return next();
  } catch (err) {
    if (!(err instanceof serviceUsine.ErreurService)) return next(err);
    if (req.xhr || String(req.headers.accept || '').includes('application/json')) {
      return res.status(403).json({ success: false, code: 'SERVICE_FERME', message: err.message });
    }
    req.flash('message', { text: err.message, type: 'danger' });
    return res.redirect(req.get('Referer') || '/');
  }
};
