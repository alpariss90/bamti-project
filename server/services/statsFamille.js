// Statistiques de la famille (Étape 4, fonctionnalité 6) — décisions du 2026-11-27 :
// - chiffre principal = sachets DONNÉS À LA CAISSE (dotations non annulées, comptées au jour du bon, comme les plafonds) ;
//   à côté : REMIS par l'usine et RESTE À REMETTRE (bons non annulés) ; exceptions reçues (non annulées) ;
// - bons annulés : ne comptent pas, visibles dans le détail ;
// - membres désactivés : affichés seulement s'ils ont quelque chose sur la période ;
// - valeur estimée au prix de vente (config/constantes.js : PRIX_SACHET_ESTIME), à titre indicatif.
const { Op } = require('sequelize');
const db = require('../models');
const { aujourdhui, ajouterJours, periodeContenant, periodePrecedente, formatFR } = require('./rapport/periode');
const { jourNiamey } = require('./carteComptes');
const { PRIX_SACHET_ESTIME } = require('../config/constantes');

const { MembreFamille, Carte, CarteMouvement, BonEnlevement, User } = db;

class ErreurStats extends Error {}

const CHOIX = {
  jour: 'Aujourd’hui',
  semaine: 'Cette semaine',
  mois: 'Ce mois',
  mois_dernier: 'Le mois dernier',
  libre: 'Période libre',
};

const estDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// Période choisie (query : periode, du, au) → { choix, debut, fin, libelle }
function lirePeriode(query = {}) {
  const auj = aujourdhui();
  const choix = CHOIX[query.periode] ? query.periode : 'mois';
  let debut;
  let fin;
  if (choix === 'jour') ({ debut, fin } = periodeContenant('journalier', auj));
  else if (choix === 'semaine') ({ debut, fin } = periodeContenant('hebdomadaire', auj));
  else if (choix === 'mois') ({ debut, fin } = periodeContenant('mensuel', auj));
  else if (choix === 'mois_dernier') ({ debut, fin } = periodePrecedente('mensuel', auj));
  else {
    if (!estDate(query.du) || !estDate(query.au)) throw new ErreurStats('Indiquez les deux dates de la période (du … au …).');
    if (query.du > query.au) throw new ErreurStats('La date de début doit être avant la date de fin.');
    debut = query.du;
    fin = query.au;
  }
  const libelle = debut === fin ? `le ${formatFR(debut)}` : `du ${formatFR(debut)} au ${formatFR(fin)}`;
  return { choix, debut, fin, libelle };
}

// Lignes du relevé (dotation, exception) des cartes famille sur la période, avec leur état (annulée ou non)
async function mouvementsPeriode({ debut, fin, idMembre }) {
  const cartes = await Carte.findAll({
    where: { type: 'famille', ...(idMembre ? { id_membre: idMembre } : {}) },
    attributes: ['id', 'id_membre'],
  });
  if (!cartes.length) return [];
  const membreDeCarte = Object.fromEntries(cartes.map(c => [c.id, c.id_membre]));
  // Marge d'un jour de chaque côté (fuseau), puis filtre exact sur le jour à Niamey
  const lignes = (await CarteMouvement.findAll({
    where: {
      id_carte: { [Op.in]: cartes.map(c => c.id) },
      type: { [Op.in]: ['dotation', 'exception'] },
      date_operation: {
        [Op.gte]: new Date(`${ajouterJours(debut, -1)}T00:00:00Z`),
        [Op.lt]: new Date(`${ajouterJours(fin, 2)}T00:00:00Z`),
      },
    },
    include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
    order: [['date_operation', 'ASC'], ['id', 'ASC']],
  })).filter(l => {
    const j = jourNiamey(l.date_operation);
    return j >= debut && j <= fin;
  });
  const annulations = lignes.length ? await CarteMouvement.findAll({
    where: { id_mouvement_annule: { [Op.in]: lignes.map(l => l.id) } },
    include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
  }) : [];
  const annulee = Object.fromEntries(annulations.map(a => [a.id_mouvement_annule, a]));
  const idsBons = lignes.map(l => l.id_bon).filter(Boolean);
  const bons = idsBons.length ? Object.fromEntries((await BonEnlevement.findAll({ where: { id: idsBons } })).map(b => [b.id, b])) : {};
  return lignes.map(l => ({
    ligne: l,
    idMembre: membreDeCarte[l.id_carte],
    annulation: annulee[l.id] || null,
    bon: l.id_bon ? bons[l.id_bon] || null : null,
  }));
}

const valide = m => !m.annulation && !(m.bon && m.bon.statut === 'annule');

function cumuler(mouvements) {
  const c = { nbBons: 0, donnes: 0, remis: 0, resteARemettre: 0, exceptions: 0 };
  for (const m of mouvements.filter(valide)) {
    if (m.ligne.type === 'exception') {
      c.exceptions += m.ligne.quantite;
    } else {
      c.nbBons += 1;
      c.donnes += m.ligne.quantite;
      const remis = m.bon ? m.bon.quantite_enlevee : 0;
      c.remis += remis;
      // Bon clôturé : plus rien à remettre
      c.resteARemettre += m.bon && m.bon.statut === 'cloture' ? 0 : Math.max(m.ligne.quantite - remis, 0);
    }
  }
  c.valeur = c.donnes * PRIX_SACHET_ESTIME;
  return c;
}

// Tableau : une ligne par membre (actifs + désactivés qui ont quelque chose) et le total de la famille
async function tableau(periode) {
  const [membres, mouvements] = await Promise.all([
    MembreFamille.findAll({ order: [['nom', 'ASC'], ['prenom', 'ASC']] }),
    mouvementsPeriode(periode),
  ]);
  const parMembre = {};
  for (const m of mouvements) (parMembre[m.idMembre] = parMembre[m.idMembre] || []).push(m);
  const lignes = membres
    .filter(m => m.actif || (parMembre[m.id] || []).length)
    .map(m => ({ membre: m, ...cumuler(parMembre[m.id] || []) }));
  const total = cumuler(mouvements);
  return { periode, lignes, total, prix: PRIX_SACHET_ESTIME };
}

// Détail d'un membre : ses bons (annulés compris) et ses exceptions sur la période
async function detail(idMembre, periode) {
  const membre = await MembreFamille.findByPk(Number(idMembre) || 0);
  if (!membre) throw new ErreurStats('Membre introuvable.');
  const mouvements = await mouvementsPeriode({ ...periode, idMembre: membre.id });
  return {
    periode,
    membre,
    total: cumuler(mouvements),
    dotations: mouvements.filter(m => m.ligne.type === 'dotation'),
    exceptions: mouvements.filter(m => m.ligne.type === 'exception'),
    prix: PRIX_SACHET_ESTIME,
  };
}

module.exports = { ErreurStats, CHOIX, lirePeriode, tableau, detail };
