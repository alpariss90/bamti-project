// Gain du revendeur (décisions du 2026-12-29) : sachets VENDUS × taux, que la vente soit payée, échelonnée ou
// « Pas payé » (jamais l'argent encaissé). Le taux a un historique (table revendeur_taux_gain) :
//   - un nouveau taux vaut à partir d'aujourd'hui (jour de Niamey), ventes du jour comprises ;
//     plusieurs changements le même jour : le dernier compte ;
//   - chaque vente prend le taux en vigueur à SA date de vente (même arrivée plus tard au serveur) ;
//   - le taux d'avant l'historique est gardé pour tout le passé (ligne « depuis toujours », DATE_ORIGINE).
// revendeurs.gain_par_sachet reste le taux actuel (connexion de l'application, fiche, formulaire).
const db = require('../models');
const { aujourdhui } = require('./rapport/periode');

const { RevendeurTauxGain } = db;

// Première ligne d'un revendeur : valable pour tout le passé
const DATE_ORIGINE = '2000-01-01';

// Lignes de l'historique, de la plus ancienne à la plus récente
async function historique(idRevendeur, transaction) {
  if (!idRevendeur) return [];
  return RevendeurTauxGain.findAll({
    where: { id_revendeur: idRevendeur },
    order: [['date_debut', 'ASC'], ['id', 'ASC']],
    transaction
  });
}

// Taux en vigueur à une date ('AAAA-MM-JJ') : dernière ligne commencée ce jour-là ou avant ;
// avant la première ligne → la première ; aucun historique → tauxActuel
function tauxA(lignes, date, tauxActuel = 0) {
  if (!lignes.length) return Number(tauxActuel) || 0;
  const jour = String(date).slice(0, 10);
  let taux = Number(lignes[0].taux);
  for (const l of lignes) {
    if (String(l.date_debut) <= jour) taux = Number(l.taux);
    else break;
  }
  return taux;
}

// Gain de chaque vente et total, avec le détail par taux (pour l'affichage « 40 sachets × 5 F + 20 × 7 F »)
function calculer(ventes, lignes, tauxActuel = 0) {
  const parTaux = new Map();
  let total = 0;
  const gains = ventes.map(v => {
    const taux = tauxA(lignes, v.date_vente, tauxActuel);
    const quantite = Number(v.quantite) || 0;
    const gain = quantite * taux;
    total += gain;
    const d = parTaux.get(taux) || { taux, quantite: 0, gain: 0 };
    d.quantite += quantite;
    d.gain += gain;
    parTaux.set(taux, d);
    return { taux, gain };
  });
  const detail = [...parTaux.values()].sort((a, b) => a.taux - b.taux);
  return { gains, total, detail };
}

// Texte du détail : « 60 sachets × 5 F » ou « 40 sachets × 5 F + 20 sachets × 7 F »
function texteDetail(detail) {
  const fmt = n => Number(n).toLocaleString('fr-FR');
  return detail.map(d => `${fmt(d.quantite)} sachets × ${fmt(d.taux)} F`).join(' + ');
}

// Première ligne à la création d'un revendeur
async function initialiser({ idRevendeur, taux, id_user }, transaction) {
  return RevendeurTauxGain.create({ id_revendeur: idRevendeur, taux: Number(taux), date_debut: DATE_ORIGINE, id_user: id_user || null }, { transaction });
}

// Changement de taux (fiche du revendeur) : rien si le taux ne change pas ; sinon ligne d'aujourd'hui
// (créée, ou remplacée si le taux a déjà changé aujourd'hui). Un revendeur sans historique (créé avant
// la table, SQL z4 oublié) reçoit d'abord son ancien taux depuis toujours : le passé ne bouge pas.
async function changerTaux({ revendeur, taux, id_user }, transaction) {
  const nouveau = Number(taux);
  const lignes = await historique(revendeur.id, transaction);
  if (!lignes.length) {
    await initialiser({ idRevendeur: revendeur.id, taux: revendeur.gain_par_sachet }, transaction);
    lignes.push({ taux: revendeur.gain_par_sachet, date_debut: DATE_ORIGINE });
  }
  const jour = aujourdhui();
  if (tauxA(lignes, jour) === nouveau) return null;
  const duJour = await RevendeurTauxGain.findOne({ where: { id_revendeur: revendeur.id, date_debut: jour }, transaction });
  if (duJour) return duJour.update({ taux: nouveau, id_user: id_user || null }, { transaction });
  return RevendeurTauxGain.create({ id_revendeur: revendeur.id, taux: nouveau, date_debut: jour, id_user: id_user || null }, { transaction });
}

module.exports = { DATE_ORIGINE, historique, tauxA, calculer, texteDetail, initialiser, changerTaux };
