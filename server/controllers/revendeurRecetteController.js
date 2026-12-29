/**
 * Controller admin — Recette des revendeurs
 * Recette du jour & recette par période
 * Les données sont lues depuis les tables *_tmp (données mobiles synchronisées).
 */
const db = require('../models');
const { VenteTmp, PaiementTmp, ClientTmp, Revendeur, User } = db;
const { Op } = require('sequelize');
const { aujourdhui } = require('../services/rapport/periode'); // date du jour à Niamey ('AAAA-MM-JJ')
const gainRevendeur = require('../services/gainRevendeur');

// Gain (2026-12-29) : sachets vendus × taux en vigueur à la date de chaque vente (historique du taux)
async function _buildStats(ventes, rev) {
  const lignes = await gainRevendeur.historique(rev?.id);
  const { gains, total, detail } = gainRevendeur.calculer(ventes, lignes, rev?.gain_par_sachet);
  let totalVente = 0, totalEncaisse = 0, totalReste = 0, totalQte = 0;
  const rows = ventes.map((v, i) => {
    const montantTotal = v.quantite * v.prix_unitaire;
    const montantPayes = v.Paiements?.reduce((s, p) => s + p.montant, 0) || 0;
    const reste = montantTotal - montantPayes;
    totalVente    += montantTotal;
    totalEncaisse += montantPayes;
    totalReste    += reste;
    totalQte      += v.quantite;
    return { ...v.toJSON(), montantTotal, montantPayes, reste, gain: gains[i].gain, taux: gains[i].taux };
  });
  const texteGain = detail.length ? gainRevendeur.texteDetail(detail)
    : `0 sachet × ${Number(rev?.gain_par_sachet || 0).toLocaleString('fr-FR')} F`;
  return { ventes: rows, totaux: { totalVente, totalEncaisse, totalReste, totalQte, gainRevendeur: total, detailGain: detail, texteGain } };
}

// GET /revendeurs/recette/jour
exports.recetteJour = async (req, res) => {
  try {
    const revendeurs = await Revendeur.findAll({
      where: { deletedAt: null },
      include: [{ model: User, as: 'user', attributes: ['id', 'nom'] }],
      order: [['nom', 'ASC']]
    });

    const id_revendeur = req.query.id_revendeur || '';
    let ventesData = [], totaux = {}, revendeurChoisi = null;

    if (id_revendeur) {
      const rev = revendeurs.find(r => r.id == id_revendeur);
      revendeurChoisi = rev;

      const today = new Date(); today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);

      const ventes = await VenteTmp.findAll({
        where: {
          user: rev?.id_user,
          date_vente: { [Op.between]: [today, tomorrow] }
        },
        include: [
          { model: ClientTmp, as: 'Client', attributes: ['id', 'nom', 'prenom'] },
          { model: PaiementTmp, as: 'Paiements', attributes: ['montant', 'date'] }
        ],
        order: [['createdAt', 'DESC']]
      });

      ({ ventes: ventesData, totaux } = await _buildStats(ventes, rev));
    }

    res.render('revendeurs/recette_jour', {
      revendeurs, id_revendeur,
      revendeurChoisi, ventes: ventesData, totaux,
      message: null,
      pageTitle: 'Recette du jour — Revendeur'
    });
  } catch (err) {
    console.error('[RecetteJour]', err);
    req.flash('message', { text: 'Erreur serveur.', type: 'danger' });
    res.redirect('/revendeurs/index');
  }
};

// GET /revendeurs/recette/periode
exports.recettePeriode = async (req, res) => {
  try {
    const revendeurs = await Revendeur.findAll({
      where: { deletedAt: null },
      include: [{ model: User, as: 'user', attributes: ['id', 'nom'] }],
      order: [['nom', 'ASC']]
    });

    const { id_revendeur = '', date_debut = '', date_fin = '' } = req.query;
    let ventesData = [], totaux = {}, revendeurChoisi = null;

    if (id_revendeur && date_debut && date_fin) {
      const rev = revendeurs.find(r => r.id == id_revendeur);
      revendeurChoisi = rev;

      const ventes = await VenteTmp.findAll({
        where: {
          user: rev?.id_user,
          date_vente: { [Op.between]: [new Date(date_debut), new Date(date_fin)] }
        },
        include: [
          { model: ClientTmp, as: 'Client', attributes: ['id', 'nom', 'prenom'] },
          { model: PaiementTmp, as: 'Paiements', attributes: ['montant', 'date'] }
        ],
        order: [['date_vente', 'DESC']]
      });

      ({ ventes: ventesData, totaux } = await _buildStats(ventes, rev));
    }

    const today = aujourdhui();

    res.render('revendeurs/recette_periode', {
      revendeurs, id_revendeur,
      date_debut: date_debut || today,
      date_fin:   date_fin   || today,
      revendeurChoisi, ventes: ventesData, totaux,
      message: null,
      pageTitle: 'Recette par période — Revendeur'
    });
  } catch (err) {
    console.error('[RecettePeriode]', err);
    req.flash('message', { text: 'Erreur serveur.', type: 'danger' });
    res.redirect('/revendeurs/index');
  }
};
