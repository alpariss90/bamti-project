// API mobile — commandes livrées par les revendeurs (fonctionnalité 1) : liste des commandes disponibles et des
// commandes que le revendeur a prises en charge, prendre en charge, renoncer. Règles : services/commandesRevendeur.js.
// Chaque réponse renvoie la liste à jour et le reste à vendre (la réservation le diminue).
const db = require('../models');
const cr = require('../services/commandesRevendeur');
const jr = require('../services/journeeRevendeur');

const { User } = db;

async function revendeurConnecte(req) {
  const u = await User.findByPk(req.apiUser && req.apiUser.id);
  if (!u || u.profil !== 'revendeur' || !u.isActive) return null;
  return u;
}

async function etatCommandes(revendeur) {
  const { disponibles, mesCommandes } = await cr.listePourRevendeur(revendeur.id);
  const e = await jr.etat(revendeur.id);
  return {
    disponibles,
    mes_commandes: mesCommandes,
    reste_a_vendre: e.resteAVendre,
    reserve: e.reserve,
    peut_prendre: e.ouverte && e.estCharge,
  };
}

function action(contexte, travail) {
  return async (req, res) => {
    try {
      const revendeur = await revendeurConnecte(req);
      if (!revendeur) return res.status(403).json({ success: false, message: 'Revendeur introuvable ou désactivé.' });
      const message = travail ? await travail(revendeur, req) : null;
      return res.json({ success: true, ...(message ? { message } : {}), ...(await etatCommandes(revendeur)) });
    } catch (err) {
      if (err instanceof cr.ErreurPrise || err instanceof jr.ErreurJournee) {
        return res.status(400).json({ success: false, message: err.message });
      }
      console.error(`[Mobile commandes] ${contexte} :`, err);
      return res.status(500).json({ success: false, message: 'Erreur serveur.' });
    }
  };
}

// GET /api/mobile/commandes
exports.liste = action('liste', null);

// POST /api/mobile/commandes/:id/prendre
exports.prendre = action('prendre', async (revendeur, req) => {
  await cr.prendre({ id_commande: req.params.id, id_revendeur: revendeur.id });
  return 'Commande prise en charge : livrez-la avec vos sachets.';
});

// POST /api/mobile/commandes/:id/renoncer
exports.renoncer = action('renoncer', async (revendeur, req) => {
  await cr.renoncer({ id_commande: req.params.id, id_revendeur: revendeur.id });
  return 'Vous avez renoncé à cette commande : elle est de nouveau disponible.';
});
