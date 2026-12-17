// Contrôle des cartes (Étape 4, fonctionnalité 10) — LECTURE SEULE : n'écrit rien dans la base.
// À lancer depuis server/ le premier jour, puis de temps en temps :  node scripts/controleCartes.js
// Vérifie :
//   1. les soldes des cartes clients (solde enregistré = somme du relevé) ;
//   2. les membres de la famille actifs SANS CARTE ou SANS PLAFOND (refusés à la caisse) ;
//   3. un solde resté sur une carte remplacée ou désactivée (il aurait dû passer sur la nouvelle carte) ;
//   4. les bons de cartes (famille, client) pas encore remis entièrement à l'usine ;
//   5. l'interrupteur des bons d'enlèvement (dotation et retrait impossibles s'il est coupé).
const { Op } = require('sequelize');
const db = require('../models');
const comptes = require('../services/carteComptes');
const stockEau = require('../services/stockEau');
const STOCK = require('../config/stock');

const { sequelize, Carte, MembreFamille, BonEnlevement } = db;

async function controlerCartes() {
  const [soldesFaux, membres, cartesFamille, soldesPerdus, bons] = await Promise.all([
    comptes.verifierSoldes(),
    MembreFamille.findAll({ where: { actif: true }, order: [['nom', 'ASC'], ['prenom', 'ASC']] }),
    Carte.findAll({ where: { type: 'famille', actif: true }, attributes: ['id_membre'], raw: true }),
    Carte.findAll({ where: { type: 'client', actif: false, solde_sachets: { [Op.ne]: 0 } }, attributes: ['numero', 'solde_sachets'], raw: true }),
    BonEnlevement.findAll({
      where: { origine_type: { [Op.in]: ['carte_famille', 'carte_prepaye'] }, statut: { [Op.in]: ['ouvert', 'partiel'] } },
      order: [['date_bon', 'ASC'], ['id', 'ASC']],
    }),
  ]);
  const avecCarte = new Set(cartesFamille.map(c => c.id_membre));
  const nom = m => [m.nom, m.prenom].filter(Boolean).join(' ');
  return {
    bonsActifs: STOCK.bonsActifs,
    soldesFaux,
    membresSansCarte: membres.filter(m => !avecCarte.has(m.id)).map(nom),
    membresSansPlafond: membres.filter(m => [m.plafond_jour, m.plafond_semaine, m.plafond_mois].every(v => v === null || v === undefined)).map(nom),
    soldesPerdus,
    bonsEnAttente: bons.map(b => ({
      code: stockEau.formaterCode(b.code), origine: b.origine_type === 'carte_famille' ? 'famille' : 'client',
      beneficiaire: b.beneficiaire, date: b.date_bon, reste: stockEau.resteBon(b),
    })),
  };
}

// Texte affiché ; « aProbleme » = quelque chose à corriger (pas les bons en attente, qui sont normaux)
function rapport(r) {
  const lignes = [];
  const liste = (titre, elements) => lignes.push(`${titre} (${elements.length}) :`, ...elements.map(e => `  - ${e}`), '');
  lignes.push(r.bonsActifs
    ? 'Bons d’enlèvement : activés (dotation et retrait possibles).'
    : 'ATTENTION : bons d’enlèvement NON activés (config/stock.js) : dotation et retrait impossibles à la caisse.', '');
  if (r.soldesFaux.length) liste('SOLDES FAUX (solde ≠ relevé) — à signaler', r.soldesFaux.map(c => `carte ${c.numero} : solde ${c.solde}, relevé ${c.calcule}`));
  else lignes.push('Soldes des cartes : justes (solde = relevé).', '');
  if (r.membresSansCarte.length) liste('Membres actifs SANS CARTE — imprimer leur carte (page Membres)', r.membresSansCarte);
  if (r.membresSansPlafond.length) liste('Membres actifs SANS PLAFOND — refusés à la caisse tant que l’admin ne règle pas leurs plafonds', r.membresSansPlafond);
  if (r.soldesPerdus.length) liste('SOLDE SUR UNE CARTE REMPLACÉE OU DÉSACTIVÉE — à signaler', r.soldesPerdus.map(c => `carte ${c.numero} : ${c.solde_sachets} sachet(s)`));
  if (r.bonsEnAttente.length) {
    liste('Bons de cartes pas encore remis entièrement à l’usine (normal s’ils sont récents)',
      r.bonsEnAttente.map(b => `${b.code} (${b.origine}, ${b.beneficiaire || '-'}, du ${String(b.date).split('-').reverse().join('/')}) : reste ${b.reste}`));
  } else {
    lignes.push('Aucun bon de carte en attente à l’usine.', '');
  }
  const aProbleme = !r.bonsActifs || r.soldesFaux.length > 0 || r.membresSansCarte.length > 0 || r.membresSansPlafond.length > 0 || r.soldesPerdus.length > 0;
  lignes.push(aProbleme ? '→ Des points sont à corriger (voir ci-dessus).' : 'Tout est en ordre.');
  return { texte: lignes.join('\n'), aProbleme };
}

module.exports = { controlerCartes, rapport };

if (require.main === module) {
  (async () => {
    try {
      const [{ base }] = await sequelize.query('SELECT DATABASE() AS base', { type: sequelize.QueryTypes.SELECT });
      const { texte, aProbleme } = rapport(await controlerCartes());
      console.log(`\nContrôle des cartes — base « ${base} » (lecture seule)\n\n${texte}\n`);
      process.exitCode = aProbleme ? 1 : 0;
    } catch (err) {
      console.error('Erreur pendant le contrôle des cartes :', err.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}
