// API « BAMTI Usine » : service de la personne connectée (services de l'usine, 2026-12-12 ; règles :
// services/serviceUsine.js). Réponses : { success, etat: { actif, soumis, service } } (+ message).
const serviceUsine = require('../services/serviceUsine');

async function repondre(res, action, message) {
  try {
    await action();
    return res.json({ success: true, message, etat: await serviceUsine.etatPour(res.req.scanUser) });
  } catch (err) {
    if (err instanceof serviceUsine.ErreurService) return res.status(400).json({ success: false, message: err.message });
    console.error('[Scan] service :', err);
    return res.status(500).json({ success: false, message: 'Erreur serveur.' });
  }
}

function exigerSoumis(req, res) {
  if (serviceUsine.actif() && serviceUsine.estSoumis(req.scanUser)) return true;
  res.status(400).json({ success: false, message: 'Pas de service pour ce compte.' });
  return false;
}

// ── GET /api/scan/service ──
exports.etat = (req, res) => repondre(res, async () => {});

// ── POST /api/scan/service/terminer : la tablette a envoyé toutes les opérations de la personne avant d'appeler ──
exports.terminer = (req, res) => {
  if (!exigerSoumis(req, res)) return undefined;
  return repondre(res, () => serviceUsine.demanderFin({ id_user: req.scanUser.id }),
    'Fin de service demandée : prévenez le gestionnaire, qui confirme la fermeture.');
};

// ── POST /api/scan/service/annuler-fin ──
exports.annulerFin = (req, res) => {
  if (!exigerSoumis(req, res)) return undefined;
  return repondre(res, () => serviceUsine.annulerFin({ id_user: req.scanUser.id }),
    'Fin de service annulée : vous pouvez continuer à travailler.');
};
