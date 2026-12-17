// Le compte des cartes (Étape 4, fonctionnalité 1) — décisions du 2026-11-27 (PROMPT_00.md, Étape 4).
// Chaque opération laisse une ligne dans carte_mouvements, jamais modifiée ni effacée (une erreur se corrige par une
// annulation : ligne inverse, avec motif).
//   - Carte CLIENT : solde en sachets (prix figé) ; chargement (+, lié à la vente payée), retrait (−, lié au bon),
//     transfert (carte perdue : le solde passe à la nouvelle). cartes.solde_sachets est tenu à jour EN MÊME TEMPS ;
//     verifierSoldes() contrôle qu'il égale la somme du relevé.
//   - Carte FAMILLE : pas de solde ; trois plafonds par membre (jour, semaine, mois ; réglés par l'admin) ; on peut
//     prendre au plus le PLUS PETIT reste des périodes réglées ; membre sans aucun plafond : refusé ; exception de
//     l'admin = quantité en plus, comptée dans les trois périodes en cours (à sa date) ; ce qu'un membre a pris compte
//     sur TOUTES ses cartes (une carte remplacée ne remet pas les compteurs à zéro).
//   - Périodes à l'heure de Niamey : jour (minuit à minuit), semaine (lundi → dimanche), mois du calendrier.
const { Op } = require('sequelize');
const db = require('../models');
const { timezone, ajouterJours } = require('./rapport/periode');

const { sequelize, Carte, CarteMouvement, MembreFamille } = db;

class ErreurCompte extends Error {}

const PERIODES = ['jour', 'semaine', 'mois'];
const LIBELLE_PERIODE = { jour: 'aujourd’hui', semaine: 'cette semaine', mois: 'ce mois' };
const entierPositif = v => Number.isInteger(Number(v)) && Number(v) > 0;
const avecTransaction = (transaction, travail) =>
  (transaction ? travail(transaction) : sequelize.transaction(t => travail(t)));

// ── Périodes ──────────────────────────────────────────────────────────────────
// Jour AAAA-MM-JJ à Niamey d'une date (Date ou texte)
function jourNiamey(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone(), year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(date));
}

// Bornes (AAAA-MM-JJ, incluses) du jour, de la semaine (lundi → dimanche) et du mois qui contiennent « quand »
function periodes(quand = new Date()) {
  const jour = jourNiamey(quand);
  const jourSemaine = new Date(`${jour}T12:00:00Z`).getUTCDay(); // 0 = dimanche
  const lundi = ajouterJours(jour, -((jourSemaine + 6) % 7));
  const [a, m] = jour.split('-').map(Number);
  const dernierJour = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return {
    jour: { debut: jour, fin: jour },
    semaine: { debut: lundi, fin: ajouterJours(lundi, 6) },
    mois: { debut: `${jour.slice(0, 7)}-01`, fin: `${jour.slice(0, 7)}-${String(dernierJour).padStart(2, '0')}` },
  };
}

// ── Écriture d'une ligne du relevé (carte verrouillée, solde mis à jour en même temps) ──
async function ecrire(carte, ligne, t) {
  const effet = ligne.effet_solde || 0;
  if (carte.solde_sachets + effet < 0) {
    throw new ErreurCompte(`Solde insuffisant : la carte n’a que ${carte.solde_sachets} sachet(s).`);
  }
  const m = await CarteMouvement.create({
    id_carte: carte.id, effet_solde: effet, date_operation: new Date(), ...ligne,
  }, { transaction: t });
  if (effet) await carte.update({ solde_sachets: carte.solde_sachets + effet }, { transaction: t });
  return m;
}

async function carteVerrouillee(idCarte, t, typeAttendu) {
  const carte = await Carte.findByPk(Number(idCarte) || 0, { transaction: t, lock: t.LOCK.UPDATE });
  if (!carte) throw new ErreurCompte('Carte introuvable.');
  if (typeAttendu && carte.type !== typeAttendu) {
    throw new ErreurCompte(typeAttendu === 'client' ? 'Ce n’est pas une carte client.' : 'Ce n’est pas une carte famille.');
  }
  return carte;
}

function verifierActive(carte) {
  if (!carte.actif) throw new ErreurCompte('Cette carte est désactivée (remplacée ou retirée) : utilisez la nouvelle carte.');
}

function lireQuantite(quantite) {
  if (!entierPositif(quantite)) throw new ErreurCompte('La quantité doit être un nombre entier de sachets (au moins 1).');
  return Number(quantite);
}

// ── Carte client ─────────────────────────────────────────────────────────────
async function chargerCarte({ id_carte, quantite, id_vente, id_user, motif }, transaction) {
  const q = lireQuantite(quantite);
  return avecTransaction(transaction, async t => {
    const carte = await carteVerrouillee(id_carte, t, 'client');
    verifierActive(carte);
    return ecrire(carte, { type: 'chargement', quantite: q, effet_solde: q, id_vente: id_vente || null, id_user: id_user || null, motif: motif || null }, t);
  });
}

async function retirerCarte({ id_carte, quantite, id_bon, id_user }, transaction) {
  const q = lireQuantite(quantite);
  return avecTransaction(transaction, async t => {
    const carte = await carteVerrouillee(id_carte, t, 'client');
    verifierActive(carte);
    return ecrire(carte, { type: 'retrait', quantite: q, effet_solde: -q, id_bon: id_bon || null, id_user: id_user || null }, t);
  });
}

// Carte perdue : le solde de l'ancienne carte passe sur la nouvelle (deux lignes, une sur chaque carte)
async function transfererSolde({ ancienne, nouvelle, id_user }, transaction) {
  return avecTransaction(transaction, async t => {
    const a = await carteVerrouillee(ancienne.id, t);
    const n = await carteVerrouillee(nouvelle.id, t);
    const q = a.solde_sachets;
    if (q <= 0) return null;
    const motif = `Carte perdue ou remplacée : solde repris (${a.numero} → ${n.numero})`;
    await ecrire(a, { type: 'transfert_sortant', quantite: q, effet_solde: -q, id_user: id_user || null, motif }, t);
    return ecrire(n, { type: 'transfert_entrant', quantite: q, effet_solde: q, id_user: id_user || null, motif }, t);
  });
}

// ── Carte famille ────────────────────────────────────────────────────────────
// Ce qu'un membre peut encore prendre : par période réglée, plafond + exceptions − pris ; « autorise » = le plus
// petit reste ; sans aucun plafond : sansPlafond = true et autorise = 0
async function disponibleFamille(idMembre, { quand = new Date(), transaction } = {}) {
  const membre = await MembreFamille.findByPk(Number(idMembre) || 0, { transaction });
  if (!membre) throw new ErreurCompte('Membre de la famille introuvable.');
  const plafonds = { jour: membre.plafond_jour, semaine: membre.plafond_semaine, mois: membre.plafond_mois };
  const p = periodes(quand);
  const resultat = { membre, plafonds, periodes: {}, autorise: 0, sansPlafond: false };
  const reglees = PERIODES.filter(k => plafonds[k] !== null && plafonds[k] !== undefined);
  if (!reglees.length) return { ...resultat, sansPlafond: true };

  // Toutes les cartes du membre (y compris remplacées) ; mouvements depuis le plus ancien début de période
  const cartes = await Carte.findAll({ where: { id_membre: membre.id, type: 'famille' }, attributes: ['id'], transaction });
  const debut = [p.semaine.debut, p.mois.debut].sort()[0];
  const lignes = cartes.length ? await CarteMouvement.findAll({
    where: {
      id_carte: { [Op.in]: cartes.map(c => c.id) },
      type: { [Op.in]: ['dotation', 'exception'] },
      date_operation: { [Op.gte]: new Date(`${ajouterJours(debut, -1)}T00:00:00Z`) },
    },
    transaction,
  }) : [];
  const annulees = new Set(lignes.length ? (await CarteMouvement.findAll({
    where: { id_mouvement_annule: { [Op.in]: lignes.map(l => l.id) } }, attributes: ['id_mouvement_annule'], transaction,
  })).map(a => a.id_mouvement_annule) : []);
  const valides = lignes.filter(l => !annulees.has(l.id)).map(l => ({ type: l.type, quantite: l.quantite, jour: jourNiamey(l.date_operation) }));

  for (const k of PERIODES) {
    const dans = valides.filter(l => l.jour >= p[k].debut && l.jour <= p[k].fin);
    const pris = dans.filter(l => l.type === 'dotation').reduce((s, l) => s + l.quantite, 0);
    const exceptions = dans.filter(l => l.type === 'exception').reduce((s, l) => s + l.quantite, 0);
    const plafond = plafonds[k];
    resultat.periodes[k] = {
      ...p[k], plafond: plafond ?? null, pris, exceptions,
      reste: plafond === null || plafond === undefined ? null : Math.max(plafond + exceptions - pris, 0),
    };
  }
  resultat.autorise = Math.min(...reglees.map(k => resultat.periodes[k].reste));
  return resultat;
}

// Raison d'un refus (pour la caisse) : sans plafond, ou période épuisée
function raisonRefus(dispo, quantite) {
  if (dispo.sansPlafond) return 'Aucune quantité n’a encore été réglée pour ce membre par l’admin : retrait refusé.';
  const bloquante = PERIODES.find(k => dispo.periodes[k].reste !== null && dispo.periodes[k].reste < quantite);
  if (!bloquante) return null;
  const per = dispo.periodes[bloquante];
  return dispo.autorise === 0
    ? `Quantité épuisée ${LIBELLE_PERIODE[bloquante]} (${per.pris} pris sur ${per.plafond + per.exceptions}) : retrait refusé. L’admin peut accorder une exception.`
    : `Au plus ${dispo.autorise} sachet(s) ${LIBELLE_PERIODE[bloquante]} (${per.pris} déjà pris sur ${per.plafond + per.exceptions}).`;
}

async function doterFamille({ id_carte, quantite, id_bon, id_user, quand }, transaction) {
  const q = lireQuantite(quantite);
  return avecTransaction(transaction, async t => {
    const carte = await carteVerrouillee(id_carte, t, 'famille');
    verifierActive(carte);
    const membre = await MembreFamille.findByPk(carte.id_membre, { transaction: t, lock: t.LOCK.UPDATE });
    if (!membre || !membre.actif) throw new ErreurCompte('Ce membre de la famille est désactivé : retrait refusé.');
    const dispo = await disponibleFamille(membre.id, { quand, transaction: t });
    const refus = raisonRefus(dispo, q);
    if (refus) throw new ErreurCompte(refus);
    return ecrire(carte, {
      type: 'dotation', quantite: q, id_bon: id_bon || null, id_user: id_user || null, ...(quand ? { date_operation: new Date(quand) } : {}),
    }, t);
  });
}

// Exception de l'admin : quantité en plus pour les périodes en cours ; motif obligatoire ; sur la carte active
async function accorderException({ id_membre, quantite, motif, id_user, quand }, transaction) {
  const q = lireQuantite(quantite);
  const raison = String(motif || '').trim().slice(0, 255);
  if (!raison) throw new ErreurCompte('Indiquez le motif de l’exception.');
  return avecTransaction(transaction, async t => {
    const carte = await Carte.findOne({ where: { id_membre: Number(id_membre) || 0, type: 'famille', actif: true }, transaction: t, lock: t.LOCK.UPDATE });
    if (!carte) throw new ErreurCompte('Ce membre n’a pas de carte famille active.');
    return ecrire(carte, {
      type: 'exception', quantite: q, id_user: id_user || null, motif: raison, ...(quand ? { date_operation: new Date(quand) } : {}),
    }, t);
  });
}

// ── Annulation (ligne inverse ; rien n'est effacé) ──────────────────────────────
async function annulerMouvement({ id_mouvement, motif, id_user }, transaction) {
  const raison = String(motif || '').trim().slice(0, 255);
  if (!raison) throw new ErreurCompte('Indiquez le motif de l’annulation.');
  return avecTransaction(transaction, async t => {
    const m = await CarteMouvement.findByPk(Number(id_mouvement) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!m) throw new ErreurCompte('Opération introuvable.');
    if (m.type === 'annulation') throw new ErreurCompte('Une annulation ne s’annule pas.');
    if (m.type === 'transfert_sortant' || m.type === 'transfert_entrant') throw new ErreurCompte('Un transfert de carte perdue ne s’annule pas.');
    if (await CarteMouvement.findOne({ where: { id_mouvement_annule: m.id }, transaction: t })) {
      throw new ErreurCompte('Cette opération est déjà annulée.');
    }
    const carte = await carteVerrouillee(m.id_carte, t);
    if (m.effet_solde > 0 && carte.solde_sachets < m.effet_solde) {
      throw new ErreurCompte(`Ce chargement a déjà été utilisé en partie : la carte n’a plus que ${carte.solde_sachets} sachet(s).`);
    }
    return ecrire(carte, {
      type: 'annulation', quantite: m.quantite, effet_solde: -m.effet_solde, id_mouvement_annule: m.id,
      id_vente: m.id_vente, id_bon: m.id_bon, id_user: id_user || null, motif: raison,
    }, t);
  });
}

// ── Contrôles ─────────────────────────────────────────────────────────────────
async function soldeCalcule(idCarte, transaction) {
  return (await CarteMouvement.sum('effet_solde', { where: { id_carte: idCarte }, transaction })) || 0;
}

// Cartes dont le solde enregistré n'égale pas la somme du relevé : [{ id, numero, solde, calcule }]
async function verifierSoldes() {
  const [cartes, sommes] = await Promise.all([
    Carte.findAll({ attributes: ['id', 'numero', 'solde_sachets'], raw: true }),
    CarteMouvement.findAll({ attributes: ['id_carte', [sequelize.fn('SUM', sequelize.col('effet_solde')), 'total']], group: ['id_carte'], raw: true }),
  ]);
  const parCarte = Object.fromEntries(sommes.map(s => [s.id_carte, Number(s.total) || 0]));
  return cartes
    .map(c => ({ id: c.id, numero: c.numero, solde: c.solde_sachets, calcule: parCarte[c.id] || 0 }))
    .filter(c => c.solde !== c.calcule);
}

module.exports = {
  ErreurCompte,
  PERIODES,
  jourNiamey,
  periodes,
  chargerCarte,
  retirerCarte,
  transfererSolde,
  disponibleFamille,
  raisonRefus,
  doterFamille,
  accorderException,
  annulerMouvement,
  soldeCalcule,
  verifierSoldes,
};
