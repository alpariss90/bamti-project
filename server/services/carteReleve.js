// Relevé de la carte client (Étape 4, fonctionnalité 9) — décisions du 2026-11-27 :
// - le relevé d'un client reprend TOUTES ses cartes (ancienne et nouvelle après une carte perdue, avec les transferts) ;
// - une ligne par opération : date, opération (chargement + montant payé, retrait + n° du bon, annulation + motif,
//   transfert), entrée, sortie, solde après, qui ; solde au début, total chargé, total retiré, solde à la fin.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const { aujourdhui, formatFR } = require('./rapport/periode');
const statsFamille = require('./statsFamille');
const { jourNiamey } = require('./carteComptes');

const { Carte, CarteMouvement, BonEnlevement, Client, Vente, User, sequelize } = db;

class ErreurReleve extends Error {}

const CHOIX = {
  tout: 'Tout',
  mois: 'Ce mois',
  mois_dernier: 'Le mois dernier',
  libre: 'Période libre',
};

// Période du relevé (query : periode, du, au) ; « tout » par défaut
function lirePeriode(query = {}) {
  const choix = CHOIX[query.periode] ? query.periode : 'tout';
  if (choix === 'tout') return { choix, debut: null, fin: aujourdhui(), libelle: `tout, jusqu’au ${formatFR(aujourdhui())}` };
  try {
    return statsFamille.lirePeriode({ ...query, periode: choix });
  } catch (err) {
    if (err instanceof statsFamille.ErreurStats) throw new ErreurReleve(err.message);
    throw err;
  }
}

const LIBELLE = {
  chargement: 'Chargement',
  retrait: 'Retrait',
  transfert_sortant: 'Transfert vers la nouvelle carte (carte perdue)',
  transfert_entrant: 'Reprise du solde de l’ancienne carte',
  annulation: 'Annulation',
};

async function releveClient(idClient, periode) {
  const client = await Client.findByPk(Number(idClient) || 0);
  if (!client) throw new ErreurReleve('Client introuvable.');
  const cartesClient = await Carte.findAll({ where: { type: 'client', id_client: client.id }, order: [['id', 'ASC']] });
  if (!cartesClient.length) throw new ErreurReleve('Ce client n’a pas de carte.');
  const numeroDe = Object.fromEntries(cartesClient.map(c => [c.id, c.numero]));

  const mouvements = await CarteMouvement.findAll({
    where: { id_carte: { [Op.in]: cartesClient.map(c => c.id) } },
    include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
    order: [['date_operation', 'ASC'], ['id', 'ASC']],
  });
  const parId = Object.fromEntries(mouvements.map(m => [m.id, m]));
  const annulees = Object.fromEntries(mouvements.filter(m => m.type === 'annulation').map(m => [m.id_mouvement_annule, m]));

  // Montants des chargements (vente encore là, ou vente annulée copiée dans ventes_annuler)
  const idsVentes = [...new Set(mouvements.map(m => m.id_vente).filter(Boolean))];
  const montants = {};
  if (idsVentes.length) {
    (await Vente.findAll({ where: { id: idsVentes }, attributes: ['id', 'montant', 'prix_unitaire', 'bonus'] }))
      .forEach(v => { montants[v.id] = { montant: v.montant, prix: v.prix_unitaire, bonus: v.bonus || 0 }; });
    const manquants = idsVentes.filter(id => !montants[id]);
    if (manquants.length) {
      const [rows] = await sequelize.query('SELECT id, montant, prix_unitaire, bonus FROM ventes_annuler WHERE id IN (:ids)', { replacements: { ids: manquants } });
      rows.forEach(v => { montants[v.id] = { montant: Number(v.montant), prix: Number(v.prix_unitaire), bonus: Number(v.bonus) || 0 }; });
    }
  }
  const idsBons = [...new Set(mouvements.map(m => m.id_bon).filter(Boolean))];
  const bons = idsBons.length ? Object.fromEntries((await BonEnlevement.findAll({ where: { id: idsBons } })).map(b => [b.id, b])) : {};

  let solde = 0;
  let soldeDebut = 0;
  const lignes = [];
  for (const m of mouvements) {
    const jour = jourNiamey(m.date_operation);
    if (jour > periode.fin) break;
    solde += m.effet_solde;
    if (periode.debut && jour < periode.debut) {
      soldeDebut = solde;
      continue;
    }
    const annule = m.type === 'annulation' ? parId[m.id_mouvement_annule] : null;
    let libelle = LIBELLE[m.type] || m.type;
    if (annule) libelle = `Annulation du ${annule.type === 'chargement' ? 'chargement' : annule.type === 'retrait' ? 'retrait' : 'mouvement'}`;
    const bon = m.id_bon ? bons[m.id_bon] : null;
    lignes.push({
      mouvement: m,
      libelle,
      detail: [
        m.type === 'chargement' && montants[m.id_vente] ? `${new Intl.NumberFormat('fr-FR').format(montants[m.id_vente].montant)} F payés` : null,
        m.type === 'chargement' && montants[m.id_vente] && montants[m.id_vente].bonus > 0 ? `dont ${montants[m.id_vente].bonus} sachets de bonus` : null,
        bon ? `bon n° ${stockEau.formaterCode(bon.code)}` : null,
        m.motif,
        cartesClient.length > 1 ? `carte ${numeroDe[m.id_carte]}` : null,
      ].filter(Boolean).join(' · '),
      entree: m.effet_solde > 0 ? m.effet_solde : 0,
      sortie: m.effet_solde < 0 ? -m.effet_solde : 0,
      solde,
      auteur: m.auteur ? m.auteur.nom || m.auteur.login : null,
      annulee: annulees[m.id] || null,
      // Chargement encore annulable (pas déjà annulé) : le bouton n'apparaît que pour l'admin
      annulable: m.type === 'chargement' && !annulees[m.id],
    });
  }
  // Totaux de la période : chargements et retraits qui tiennent (non annulés)
  const valides = lignes.filter(l => !l.annulee);
  const total = {
    charge: valides.filter(l => l.mouvement.type === 'chargement').reduce((s, l) => s + l.mouvement.quantite, 0),
    retire: valides.filter(l => l.mouvement.type === 'retrait').reduce((s, l) => s + l.mouvement.quantite, 0),
    paye: valides.filter(l => l.mouvement.type === 'chargement').reduce((s, l) => s + (montants[l.mouvement.id_vente] ? montants[l.mouvement.id_vente].montant : 0), 0),
  };
  if (!periode.debut) soldeDebut = 0;
  const carteActive = cartesClient.find(c => c.actif) || null;
  return { client, cartes: cartesClient, carteActive, periode, lignes, soldeDebut, soldeFin: solde, total };
}

module.exports = { ErreurReleve, CHOIX, lirePeriode, releveClient };
