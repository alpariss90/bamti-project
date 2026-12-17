/**
 * Authentification de l'application de scan (Étape 2) : jeton JWT marqué « scan », profils usine et gestionnaire.
 * Un jeton de l'application revendeur est refusé ici (et un jeton de scan est refusé par middleware/authJwt.js).
 * L'utilisateur est relu en base à chaque appel : un compte désactivé ou changé de profil perd l'accès tout de suite.
 *
 *   authScan                  → req.scanUser = l'utilisateur (id, nom, login, profil)
 *   exigerDroit('perm')       → droit précis de config/permissions.js (ex. 'stock.scanner' = usine seule)
 */
const jwt = require('jsonwebtoken');
const db = require('../models');
const { aLaPermission } = require('./autorise');
const { enregistrerActivite } = require('../utils/activiteUtilisateur');

const JWT_SECRET = process.env.JWT_SECRET || 'bamti_jwt_secret_key_2024';
const PROFILS_SCAN = ['usine', 'gestionnaire'];

async function authScan(req, res, next) {
  const entete = req.headers['authorization'];
  if (!entete || !entete.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Connexion requise. Veuillez vous connecter.' });
  }
  let jeton;
  try {
    jeton = jwt.verify(entete.split(' ')[1], JWT_SECRET);
  } catch (err) {
    const message = err.name === 'TokenExpiredError' ? 'Session expirée. Veuillez vous reconnecter.' : 'Connexion invalide. Veuillez vous reconnecter.';
    return res.status(401).json({ success: false, message });
  }
  if (jeton.app !== 'scan') {
    return res.status(403).json({ success: false, message: 'Accès réservé à l’application de scan.' });
  }
  try {
    const user = await db.User.findByPk(jeton.id, { attributes: ['id', 'nom', 'login', 'profil', 'isActive'] });
    if (!user || !user.isActive || !PROFILS_SCAN.includes(user.profil)) {
      return res.status(403).json({ success: false, message: 'Compte désactivé ou non autorisé. Contactez l’administrateur.' });
    }
    req.scanUser = user;
    enregistrerActivite(user.id, 'mobile');
    return next();
  } catch (err) {
    console.error('[Scan] authScan :', err);
    return res.status(500).json({ success: false, message: 'Erreur serveur.' });
  }
}

function exigerDroit(permission) {
  return (req, res, next) => {
    if (!req.scanUser || !aLaPermission(req.scanUser.profil, permission)) {
      return res.status(403).json({ success: false, message: 'Vous n’avez pas le droit de faire cette opération.' });
    }
    return next();
  };
}

// Services de l'usine (2026-12-12) : une opération du profil usine exige son service ouvert (config/usine.js).
// À placer après authScan. Refus : 403 avec code « SERVICE_FERME » (l'application montre l'écran du service).
// req.serviceUsine = le service ouvert (null si la règle ne s'applique pas).
async function exigerServiceOuvert(req, res, next) {
  const serviceUsine = require('../services/serviceUsine');
  try {
    req.serviceUsine = await serviceUsine.exigerServiceOuvert(req.scanUser);
    return next();
  } catch (err) {
    if (err instanceof serviceUsine.ErreurService) {
      return res.status(403).json({ success: false, code: 'SERVICE_FERME', message: err.message });
    }
    console.error('[Scan] exigerServiceOuvert :', err);
    return res.status(500).json({ success: false, message: 'Erreur serveur.' });
  }
}

module.exports = { authScan, exigerDroit, exigerServiceOuvert, PROFILS_SCAN, JWT_SECRET };
