// Tableau de bord du patron (profil visualisation) — refonte, fonctionnalité 1 (2026-12-10).
// Vue d'ensemble, jamais ligne par ligne. Trois sortes de chiffres, toujours étiquetées sur la page :
//   - « Depuis le début » : total depuis la création de l'application (ne bouge pas avec la période) ;
//   - « Sur la période »  : le mois choisi (mois en cours par défaut), comparé au mois précédent ;
//   - « À ce jour »       : état du moment (ex. crédit clients).
// Remplace la vue MySQL situation_general (non testée, différente entre la production, le PC et bamti_test).
// Les ventes annulées ne comptent pas : l'annulation les déplace de `ventes` vers `ventes_annuler`.
const db = require('../models');
const { QueryTypes } = require('sequelize');
const { aujourdhui, ajouterJours } = require('./rapport/periode');
const { ID_CLIENT_ANONYME } = require('../config/constantes');
const STOCK = require('../config/stock');
const CAISSE = require('../config/caisse');
const stockEau = require('./stockEau');
const statsFamille = require('./statsFamille');

const { sequelize } = db;
const SELECT = { type: QueryTypes.SELECT };

const NOMS_MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

const LIBELLES_TYPE_VENTE = { livrer: 'Livraison', usine: 'Usine', carte: 'Chargement carte' };
const libelleTypeVente = t => LIBELLES_TYPE_VENTE[t] || t || '—';

const nombre = v => Number(v) || 0;
const premiere = async (sql, replacements = {}) => (await sequelize.query(sql, { ...SELECT, replacements }))[0] || {};
const lignes = (sql, replacements = {}) => sequelize.query(sql, { ...SELECT, replacements });

// Restitutions de l'ancien système (annulation d'une vente) : entrées de stock qui ne sont pas de la production
const PAS_UNE_RESTITUTION = "(observation IS NULL OR observation NOT LIKE 'Restitution%')";

// ── Période ──────────────────────────────────────────────────────────────────

// Mois et année valides tirés de l'URL ; sinon le mois en cours (heure de Niamey)
function periode(mois, annee) {
  const [a, m] = aujourdhui().split('-').map(Number);
  const mm = Number(mois);
  const aa = Number(annee);
  const valide = Number.isInteger(mm) && mm >= 1 && mm <= 12 && Number.isInteger(aa) && aa >= 2000 && aa <= 2100;
  return valide ? { mois: mm, annee: aa } : { mois: m, annee: a };
}

function moisPrecedent({ mois, annee }) {
  return mois === 1 ? { mois: 12, annee: annee - 1 } : { mois: mois - 1, annee };
}

// Premier jour du mois et premier jour du mois suivant ('AAAA-MM-JJ'), pour des comparaisons sur des DATE
function bornes({ mois, annee }) {
  const deux = n => String(n).padStart(2, '0');
  const suivant = mois === 12 ? { mois: 1, annee: annee + 1 } : { mois: mois + 1, annee };
  return { debut: `${annee}-${deux(mois)}-01`, fin: `${suivant.annee}-${deux(suivant.mois)}-01` };
}

const libellePeriode = ({ mois, annee }) => `${NOMS_MOIS[mois - 1]} ${annee}`;

// Années proposées dans le sélecteur : de la première vente à l'année en cours (la plus récente d'abord)
async function anneesDisponibles() {
  const annee = Number(aujourdhui().slice(0, 4));
  const r = await premiere('SELECT MIN(YEAR(date_vente)) AS premiere FROM ventes');
  const depart = Math.min(nombre(r.premiere) || annee, annee);
  const liste = [];
  for (let a = annee; a >= depart; a--) liste.push(a);
  return liste;
}

// ── Chiffres ─────────────────────────────────────────────────────────────────

// Crédit clients à ce jour : reste à payer de chaque vente (une vente payée en trop ne diminue pas les autres dettes)
const SQL_CREDIT = `
  SELECT COALESCE(SUM(GREATEST(v.montant - COALESCE(p.paye, 0), 0)), 0) AS credit,
         COUNT(DISTINCT CASE WHEN v.montant - COALESCE(p.paye, 0) > 0 THEN v.id_client END) AS clients
  FROM ventes v
  LEFT JOIN (SELECT id_vente, SUM(montant) AS paye FROM paiements GROUP BY id_vente) p ON p.id_vente = v.id`;

// Bandeau « Depuis le début »
async function depuisLeDebut() {
  const [ventes, encaisse, depenses, salaires, credit, clients] = await Promise.all([
    premiere('SELECT COALESCE(SUM(montant), 0) AS ca, COALESCE(SUM(quantite), 0) AS sachets FROM ventes'),
    premiere('SELECT COALESCE(SUM(montant), 0) AS total FROM paiements'),
    premiere('SELECT COALESCE(SUM(montant_depense), 0) AS total FROM depenses WHERE isValid = 1'),
    premiere('SELECT COALESCE(SUM(montant_salaire + montant_credit + montant_gratification), 0) AS total FROM salaires'),
    premiere(SQL_CREDIT),
    premiere('SELECT COUNT(*) AS total FROM clients WHERE deletedAt IS NULL AND id <> :anonyme', { anonyme: ID_CLIENT_ANONYME })
  ]);
  return {
    ca: nombre(ventes.ca),
    sachetsVendus: nombre(ventes.sachets),
    encaisse: nombre(encaisse.total),
    depenses: nombre(depenses.total),
    salaires: nombre(salaires.total),
    credit: nombre(credit.credit),
    clientsEnDette: nombre(credit.clients),
    clients: nombre(clients.total)
  };
}

// Les chiffres d'un mois
async function chiffresDuMois(p) {
  const { debut, fin } = bornes(p);
  const r = { debut, fin };
  const [ventes, encaisse, depenses, salaires, produits] = await Promise.all([
    premiere('SELECT COALESCE(SUM(montant), 0) AS ca, COALESCE(SUM(quantite), 0) AS sachets FROM ventes WHERE date_vente >= :debut AND date_vente < :fin', r),
    premiere('SELECT COALESCE(SUM(montant), 0) AS total FROM paiements WHERE date >= :debut AND date < :fin', r),
    premiere('SELECT COALESCE(SUM(montant_depense), 0) AS total FROM depenses WHERE isValid = 1 AND date_depense >= :debut AND date_depense < :fin', r),
    premiere('SELECT COALESCE(SUM(montant_salaire + montant_credit + montant_gratification), 0) AS total FROM salaires WHERE mois = :mois AND annee = :annee', p),
    premiere(`SELECT COALESCE(SUM(quantite), 0) AS total FROM stock_sachet_entrees WHERE date_production >= :debut AND date_production < :fin AND ${PAS_UNE_RESTITUTION}`, r)
  ]);
  return {
    ca: nombre(ventes.ca),
    encaisse: nombre(encaisse.total),
    depenses: nombre(depenses.total),
    salaires: nombre(salaires.total),
    sachetsProduits: nombre(produits.total),
    sachetsVendus: nombre(ventes.sachets),
    // Indication, pas une comptabilité : ce qui est entré en caisse moins les dépenses validées et les salaires
    resultat: nombre(encaisse.total) - nombre(depenses.total) - nombre(salaires.total)
  };
}

// Variation en % par rapport au mois précédent (null : rien le mois précédent, pas de comparaison possible)
function variation(valeur, precedent) {
  if (!precedent) return null;
  return Math.round(((valeur - precedent) / Math.abs(precedent)) * 1000) / 10;
}

// Cartes « Sur la période » : chaque chiffre avec celui du mois précédent et la variation
async function surLaPeriode(p) {
  const precedente = moisPrecedent(p);
  const [actuel, avant] = await Promise.all([chiffresDuMois(p), chiffresDuMois(precedente)]);
  const cartes = {};
  for (const cle of Object.keys(actuel)) {
    cartes[cle] = { valeur: actuel[cle], precedent: avant[cle], variation: variation(actuel[cle], avant[cle]) };
  }
  return { periode: p, libelle: libellePeriode(p), libellePrecedent: libellePeriode(precedente), cartes };
}

// Meilleur mois de vente depuis le début (null tant qu'il n'y a aucune vente)
async function meilleurMois() {
  const r = await premiere(`
    SELECT YEAR(date_vente) AS annee, MONTH(date_vente) AS mois, SUM(montant) AS total
    FROM ventes GROUP BY YEAR(date_vente), MONTH(date_vente) ORDER BY total DESC LIMIT 1`);
  if (!r.annee) return null;
  return { libelle: libellePeriode({ mois: nombre(r.mois), annee: nombre(r.annee) }), total: nombre(r.total) };
}

// ── Graphiques et tableaux (refonte F2) ──────────────────────────────────────

const LIBELLES_MOIS_COURTS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

// Une série de 12 mois (ou de N jours) à partir de lignes { n, total }
function serie(rows, taille) {
  const t = Array(taille).fill(0);
  rows.forEach(r => { const i = nombre(r.n) - 1; if (i >= 0 && i < taille) t[i] = nombre(r.total); });
  return t;
}

// Graphiques : l'année de la période mois par mois, le mois de la période jour par jour, les répartitions
async function graphiques(p) {
  const { debut, fin } = bornes(p);
  const annee = { debut: `${p.annee}-01-01`, fin: `${p.annee + 1}-01-01` };
  const nbJours = new Date(p.annee, p.mois, 0).getDate();
  const [vMois, eMois, dMois, vJours, dJours, parType, parCategorie] = await Promise.all([
    lignes('SELECT MONTH(date_vente) AS n, SUM(montant) AS total FROM ventes WHERE date_vente >= :debut AND date_vente < :fin GROUP BY MONTH(date_vente)', annee),
    lignes('SELECT MONTH(date) AS n, SUM(montant) AS total FROM paiements WHERE date >= :debut AND date < :fin GROUP BY MONTH(date)', annee),
    lignes('SELECT MONTH(date_depense) AS n, SUM(montant_depense) AS total FROM depenses WHERE isValid = 1 AND date_depense >= :debut AND date_depense < :fin GROUP BY MONTH(date_depense)', annee),
    lignes('SELECT DAY(date_vente) AS n, SUM(montant) AS total FROM ventes WHERE date_vente >= :debut AND date_vente < :fin GROUP BY DAY(date_vente)', { debut, fin }),
    lignes('SELECT DAY(date_depense) AS n, SUM(montant_depense) AS total FROM depenses WHERE isValid = 1 AND date_depense >= :debut AND date_depense < :fin GROUP BY DAY(date_depense)', { debut, fin }),
    lignes('SELECT type_vente, SUM(montant) AS total FROM ventes WHERE date_vente >= :debut AND date_vente < :fin GROUP BY type_vente ORDER BY total DESC', { debut, fin }),
    lignes(`SELECT COALESCE(t.libelle, 'Sans catégorie') AS categorie, SUM(d.montant_depense) AS total
            FROM depenses d LEFT JOIN type_depenses t ON t.id = d.id_type_depense
            WHERE d.isValid = 1 AND d.date_depense >= :debut AND d.date_depense < :fin
            GROUP BY d.id_type_depense, t.libelle ORDER BY total DESC`, annee)
  ]);
  return {
    annee: p.annee,
    parMois: { labels: LIBELLES_MOIS_COURTS, ventes: serie(vMois, 12), encaisse: serie(eMois, 12), depenses: serie(dMois, 12) },
    parJour: {
      labels: Array.from({ length: nbJours }, (_, i) => String(i + 1)),
      ventes: serie(vJours, nbJours),
      depenses: serie(dJours, nbJours)
    },
    caParType: { labels: parType.map(t => libelleTypeVente(t.type_vente)), valeurs: parType.map(t => nombre(t.total)) },
    depensesAnnee: { labels: parCategorie.map(c => c.categorie), valeurs: parCategorie.map(c => nombre(c.total)) }
  };
}

// Les 10 premiers clients de la période, comparés au mois précédent (sur date_vente et montant, comme le reste)
async function topClients(p) {
  const actuel = bornes(p);
  const avant = bornes(moisPrecedent(p));
  const rows = await lignes(`
    SELECT ${nomClient} AS client,
           SUM(CASE WHEN v.date_vente >= :debut AND v.date_vente < :fin THEN v.montant ELSE 0 END) AS courant,
           SUM(CASE WHEN v.date_vente >= :debutAvant AND v.date_vente < :debut THEN v.montant ELSE 0 END) AS precedent,
           DATE_FORMAT(MAX(CASE WHEN v.date_vente < :fin THEN v.date_vente END), '%d/%m/%Y') AS derniere
    FROM ventes v LEFT JOIN clients c ON c.id = v.id_client
    WHERE v.date_vente >= :debutAvant AND v.date_vente < :fin
    GROUP BY v.id_client, c.nom, c.prenom
    HAVING courant > 0
    ORDER BY courant DESC LIMIT ${TOP}`, { debut: actuel.debut, fin: actuel.fin, debutAvant: avant.debut });
  return rows.map(r => {
    const courant = nombre(r.courant);
    const precedent = nombre(r.precedent);
    const tendance = !precedent ? 'nouveau' : courant > precedent ? 'hausse' : courant < precedent ? 'baisse' : 'stable';
    return { client: r.client || '—', courant, precedent, tendance, derniere: r.derniere || '—' };
  });
}

// Dépenses validées de la période par catégorie, avec la part de chacune
async function depensesParCategorie(p) {
  const rows = await lignes(`
    SELECT COALESCE(t.libelle, 'Sans catégorie') AS categorie, SUM(d.montant_depense) AS total
    FROM depenses d LEFT JOIN type_depenses t ON t.id = d.id_type_depense
    WHERE d.isValid = 1 AND d.date_depense >= :debut AND d.date_depense < :fin
    GROUP BY d.id_type_depense, t.libelle ORDER BY total DESC`, bornes(p));
  const total = rows.reduce((s, r) => s + nombre(r.total), 0);
  return rows.map(r => ({
    categorie: r.categorie,
    total: nombre(r.total),
    part: total ? Math.round((nombre(r.total) / total) * 1000) / 10 : 0
  }));
}

// Ventes non soldées à ce jour, par ancienneté (jours depuis la date de la vente, heure de Niamey ;
// une date dans le futur compte dans la première tranche, pour que les tranches fassent toujours le total)
const TRANCHES = [
  { cle: 'recentes', libelle: 'Moins de 7 jours', min: -Infinity, max: 6 },
  { cle: 'moyennes', libelle: '7 à 30 jours', min: 7, max: 30 },
  { cle: 'anciennes', libelle: 'Plus de 30 jours', min: 31, max: null }
];
const SQL_NON_SOLDEES = `
  FROM ventes v
  LEFT JOIN (SELECT id_vente, SUM(montant) AS paye FROM paiements GROUP BY id_vente) p ON p.id_vente = v.id
  LEFT JOIN clients c ON c.id = v.id_client
  WHERE v.montant - COALESCE(p.paye, 0) > 0`;

async function ventesNonSoldees() {
  const rows = await lignes(`
    SELECT DATEDIFF(:jour, v.date_vente) AS age, GREATEST(v.montant - COALESCE(p.paye, 0), 0) AS reste
    ${SQL_NON_SOLDEES}`, { jour: aujourdhui() });
  return TRANCHES.map(t => {
    const dedans = rows.filter(r => nombre(r.age) >= t.min && (t.max === null || nombre(r.age) <= t.max));
    return { cle: t.cle, libelle: t.libelle, nb: dedans.length, reste: dedans.reduce((s, r) => s + nombre(r.reste), 0) };
  });
}

// Ventes annulées pendant la période (date de l'annulation)
async function ventesAnnulees(p) {
  const r = await premiere(
    'SELECT COUNT(*) AS nb, COALESCE(SUM(montant), 0) AS montant FROM ventes_annuler WHERE DATE(createdAt) >= :debut AND DATE(createdAt) < :fin',
    bornes(p));
  return { nb: nombre(r.nb), montant: nombre(r.montant) };
}

// Points d'attention : ventes non soldées (à ce jour) et ventes annulées (sur la période)
async function pointsAttention(p) {
  const [nonSoldees, annulees] = await Promise.all([ventesNonSoldees(), ventesAnnulees(p)]);
  return { nonSoldees, annulees };
}

// ── Stock d'eau et bons (refonte F3) — seulement quand le nouveau suivi est en service (bonsActifs) ──

const LIBELLES_ORIGINE = {
  vente: 'Vente', commande: 'Commande', reservation: 'Réservation', ticket: 'Ticket',
  carte_famille: 'Carte famille', carte_prepaye: 'Carte client prépayé', revendeur: 'Chargement revendeur', sortie: 'Sortie chauffeur'
};
const libelleOrigine = o => LIBELLES_ORIGINE[o] || o || '—';

// Ancienneté des bons non soldés : mêmes seuils que la liste des bons (config/stock.js)
function tranchesBons() {
  const orange = STOCK.ancienneteOrange;
  const rouge = STOCK.ancienneteRouge;
  return [
    { cle: 'recents', libelle: `Moins de ${orange} jours`, min: -Infinity, max: orange - 1 },
    { cle: 'orange', libelle: `${orange} à ${rouge - 1} jours`, min: orange, max: rouge - 1 },
    { cle: 'rouge', libelle: `${rouge} jours et plus`, min: rouge, max: null }
  ];
}

// Bons ouverts ou partiels : reste à retirer et ancienneté (jours depuis la date du bon, heure de Niamey)
const SQL_BONS_OUVERTS = `
  FROM bons_enlevement b
  LEFT JOIN clients c ON c.id = b.id_client
  WHERE b.statut IN ('ouvert', 'partiel') AND b.quantite_due - b.quantite_enlevee > 0`;
const nomBeneficiaire = `CASE WHEN b.beneficiaire IS NOT NULL AND b.beneficiaire <> '' THEN b.beneficiaire
  WHEN b.id_client = ${ID_CLIENT_ANONYME} THEN 'Clients de passage (Anonyme)'
  ELSE TRIM(CONCAT(COALESCE(c.nom, ''), ' ', COALESCE(c.prenom, ''))) END`;

async function bonsNonSoldes() {
  const rows = await lignes(`
    SELECT DATEDIFF(:jour, b.date_bon) AS age, b.quantite_due - b.quantite_enlevee AS reste
    ${SQL_BONS_OUVERTS}`, { jour: aujourdhui() });
  const tranches = tranchesBons().map(t => {
    const dedans = rows.filter(r => nombre(r.age) >= t.min && (t.max === null || nombre(r.age) <= t.max));
    return { cle: t.cle, libelle: t.libelle, nb: dedans.length, reste: dedans.reduce((x, r) => x + nombre(r.reste), 0) };
  });
  return { nb: rows.length, reste: rows.reduce((x, r) => x + nombre(r.reste), 0), tranches };
}

// Mouvements de la période (quantités positives à l'affichage ; les ajustements gardent leur signe).
// Une perte annulée est compensée par son annulation (mouvement « perte » positif) : les pertes sont nettes.
async function mouvementsDuMois(p) {
  const rows = await lignes(`
    SELECT type, SUM(quantite) AS total FROM mouvements_stock
    WHERE date_operation >= :debut AND date_operation < :fin GROUP BY type`, bornes(p));
  const t = Object.fromEntries(rows.map(r => [r.type, nombre(r.total)]));
  return {
    retraits: -(t.enlevement || 0) || 0, // « || 0 » : jamais de -0
    retours: t.retour || 0,
    pertes: -(t.perte || 0) || 0,
    ajustements: t.ajustement || 0
  };
}

// Dernier inventaire (null s'il n'y en a jamais eu)
async function dernierInventaire() {
  const r = await premiere(`
    SELECT DATE_FORMAT(date_inventaire, '%d/%m/%Y') AS date, stock_compte, stock_calcule, ecart,
           DATEDIFF(:jour, date_inventaire) AS jours
    FROM inventaires ORDER BY date_inventaire DESC, id DESC LIMIT 1`, { jour: aujourdhui() });
  if (!r.date) return null;
  const jours = nombre(r.jours);
  return {
    date: r.date, compte: nombre(r.stock_compte), calcule: nombre(r.stock_calcule), ecart: nombre(r.ecart),
    joursDepuis: jours, enRetard: jours > STOCK.rappelInventaireJours, rappelJours: STOCK.rappelInventaireJours
  };
}

// Bloc « Stock d'eau et bons » : à ce jour (stock, bons, inventaire) et mouvements de la période
async function stockEauEtBons(p) {
  if (!STOCK.bonsActifs) return { actif: false };
  const [stocks, bons, mouvements, inventaire] = await Promise.all([
    stockEau.detailStocks(), bonsNonSoldes(), mouvementsDuMois(p), dernierInventaire()
  ]);
  return {
    actif: true,
    aCeJour: { physique: stocks.physique, engage: stocks.engage, disponible: stocks.disponible },
    bons,
    mouvements,
    inventaire
  };
}

// ── Revendeurs et caisse (refonte F4) ────────────────────────────────────────

const nomUser = alias => `COALESCE(NULLIF(TRIM(${alias}.nom), ''), ${alias}.login, 'Inconnu')`;

// Ce qui attend une décision côté revendeurs (mêmes règles que les pastilles du menu, utils/menu.js)
async function revendeursATraiter() {
  const [ventes, envois, retours, secours, scans, commandes, forces] = await Promise.all([
    premiere('SELECT COUNT(*) AS nb, COALESCE(SUM(montant), 0) AS montant FROM ventes_tmp WHERE is_sync = 0'),
    premiere("SELECT COUNT(*) AS nb FROM envois_refuses WHERE statut = 'en_attente'"),
    premiere('SELECT COUNT(*) AS nb FROM retours_revendeur WHERE anomalie = 1 AND anomalie_verifiee_par IS NULL'),
    premiere("SELECT COUNT(*) AS nb FROM journees_revendeur WHERE cloture_par = 'gestionnaire' AND secours_verifie_par IS NULL"),
    premiere("SELECT COUNT(*) AS nb FROM mouvements_stock WHERE anomalie = 1 AND source = 'mobile' AND anomalie_verifiee_par IS NULL"),
    premiere("SELECT COUNT(*) AS nb FROM commande_prises WHERE action = 'livree' AND anomalie = 1 AND anomalie_verifiee_par IS NULL"),
    premiere("SELECT COUNT(*) AS nb FROM envois_refuses WHERE statut = 'acceptee' AND decide_par IS NOT NULL AND verifie_par IS NULL")
  ]);
  const aVerifier = {
    retours: nombre(retours.nb), secours: nombre(secours.nb), scans: nombre(scans.nb),
    commandes: nombre(commandes.nb), forces: nombre(forces.nb)
  };
  return {
    ventesAValider: { nb: nombre(ventes.nb), montant: nombre(ventes.montant) },
    envoisRefuses: nombre(envois.nb),
    aVerifier: { ...aVerifier, total: Object.values(aVerifier).reduce((x, n) => x + n, 0) }
  };
}

// La journée d'aujourd'hui (heure de Niamey) et les retours du soir encore à faire (tous les jours)
async function revendeursAujourdhui() {
  const jour = { jour: aujourdhui() };
  const [journees, charges, demandes, retours] = await Promise.all([
    premiere("SELECT COUNT(*) AS nb FROM journees_revendeur WHERE date_journee = :jour AND statut = 'ouverte'", jour),
    premiere(`SELECT COALESCE(SUM(c.quantite + COALESCE(c.bonus, 0)), 0) AS total FROM chargements_revendeur c
              JOIN journees_revendeur j ON j.id = c.id_journee WHERE j.date_journee = :jour AND c.statut = 'chargee'`, jour),
    premiere(`SELECT COUNT(*) AS nb FROM chargements_revendeur c
              JOIN journees_revendeur j ON j.id = c.id_journee
              WHERE j.date_journee = :jour AND j.statut = 'ouverte' AND c.statut IN ('demandee', 'validee')`, jour),
    premiere("SELECT COUNT(*) AS nb FROM journees_revendeur WHERE statut = 'cloturee'")
  ]);
  return {
    journeesOuvertes: nombre(journees.nb),
    charges: nombre(charges.total),
    demandesEnAttente: nombre(demandes.nb),
    retoursAFaire: nombre(retours.nb)
  };
}

// Les revendeurs sur la période : retours du soir (chargé, vendu, ramené, dette en sachets), ventes validées, encaissé
async function revendeursDuMois(p) {
  const r = bornes(p);
  const [retours, ventes, encaisse] = await Promise.all([
    premiere(`SELECT COUNT(*) AS journees, COALESCE(SUM(rr.charge + rr.bonus_charge), 0) AS charge, COALESCE(SUM(rr.vendu), 0) AS vendu,
                     COALESCE(SUM(rr.ramene + rr.bonus_ramene), 0) AS ramene, COALESCE(SUM(rr.dette), 0) AS dette
              FROM retours_revendeur rr JOIN journees_revendeur j ON j.id = rr.id_journee
              WHERE j.date_journee >= :debut AND j.date_journee < :fin`, r),
    premiere(`SELECT COALESCE(SUM(v.montant), 0) AS ca, COALESCE(SUM(v.quantite), 0) AS sachets FROM ventes v
              JOIN users u ON u.id = v.user AND u.profil = 'revendeur'
              WHERE v.date_vente >= :debut AND v.date_vente < :fin`, r),
    premiere(`SELECT COALESCE(SUM(pa.montant), 0) AS total FROM paiements pa
              JOIN users u ON u.id = pa.id_user AND u.profil = 'revendeur'
              WHERE pa.date >= :debut AND pa.date < :fin`, r)
  ]);
  return {
    journees: nombre(retours.journees),
    charge: nombre(retours.charge),
    vendu: nombre(retours.vendu),
    ramene: nombre(retours.ramene),
    dette: nombre(retours.dette),
    ca: nombre(ventes.ca),
    sachetsVendus: nombre(ventes.sachets),
    encaisse: nombre(encaisse.total)
  };
}

// Journées de caisse pas encore clôturées : jours (depuis la mise en service de la clôture) où une personne qui
// doit clôturer (caissier, gestionnaire, revendeur) a encaissé sans clôturer (même règle que caisse.journeesACloturer)
const SQL_JOURNEES_ENCAISSEES = `
  (SELECT pa.id_user, pa.date, SUM(pa.montant) AS montant FROM paiements pa
   JOIN users u ON u.id = pa.id_user AND u.profil IN (:profils)
   WHERE pa.date >= :depuis AND pa.date <= :jour
   GROUP BY pa.id_user, pa.date HAVING SUM(pa.montant) > 0) j`;
const PAS_CLOTUREE = 'NOT EXISTS (SELECT 1 FROM caisse_journees cj WHERE cj.id_user = j.id_user AND cj.date = j.date)';
const paramsACloturer = () => ({ profils: Object.keys(CAISSE.DESTINATAIRES), depuis: CAISSE.DATE_DEBUT, jour: aujourdhui() });

// Caisse à ce jour : journées encaissées pas encore clôturées, remises en attente d'acceptation
async function caisseAujourdhui() {
  const [aCloturer, remises] = await Promise.all([
    premiere(`SELECT COUNT(*) AS nb, COALESCE(SUM(j.montant), 0) AS montant FROM ${SQL_JOURNEES_ENCAISSEES} WHERE ${PAS_CLOTUREE}`, paramsACloturer()),
    premiere(`SELECT COUNT(DISTINCT cr.id) AS nb, COALESCE(SUM(l.montant_remis), 0) AS montant
              FROM caisse_remises cr JOIN caisse_remise_lignes l ON l.id_remise = cr.id WHERE cr.statut = 'en_attente'`)
  ]);
  return {
    aCloturer: { nb: nombre(aCloturer.nb), montant: nombre(aCloturer.montant) },
    remisesEnAttente: { nb: nombre(remises.nb), montant: nombre(remises.montant) }
  };
}

// Écarts constatés à la réception des remises pendant la période (attendu − remis : positif = il manque de l'argent)
const SQL_ECARTS = `
  FROM caisse_remise_lignes l JOIN caisse_remises cr ON cr.id = l.id_remise
  WHERE cr.statut = 'recue' AND ABS(l.montant_attendu - l.montant_remis) >= 0.01
    AND cr.date_reponse >= :debut AND cr.date_reponse < :fin`;
async function ecartsDuMois(p) {
  const r = await premiere(`SELECT COUNT(*) AS nb, COALESCE(SUM(l.montant_attendu - l.montant_remis), 0) AS manque ${SQL_ECARTS}`, bornes(p));
  return { nb: nombre(r.nb), manque: nombre(r.manque) };
}

// Bloc « Revendeurs et caisse »
async function revendeursEtCaisse(p) {
  const [aTraiter, jour, mois, caisse, ecarts] = await Promise.all([
    revendeursATraiter(), revendeursAujourdhui(), revendeursDuMois(p), caisseAujourdhui(), ecartsDuMois(p)
  ]);
  return { revendeurs: { aTraiter, aujourdhui: jour, periode: mois }, caisse: { ...caisse, ecarts } };
}

// ── Commandes, réservations, tournées et cartes (refonte F5) ────────────────

// Une réservation dont la vente a été annulée reste en base (la vente part dans ventes_annuler) : on l'ignore
const RESERVATION_VALIDE = '(r.id_vente IS NULL OR EXISTS (SELECT 1 FROM ventes vr WHERE vr.id = r.id_vente))';
// Une ligne du relevé d'une carte annulée par une ligne inverse ne compte pas
const PAS_ANNULEE = 'NOT EXISTS (SELECT 1 FROM carte_mouvements an WHERE an.id_mouvement_annule = m.id)';
const nomClientCommande = `CASE WHEN c.id = ${ID_CLIENT_ANONYME} THEN 'Clients de passage (Anonyme)'
  ELSE TRIM(CONCAT(COALESCE(c.nom, ''), ' ', COALESCE(c.prenom, ''))) END`;

// Commandes à ce jour : en attente, dont en retard (date de commande passée), dont prises par un revendeur
async function commandesAujourdhui() {
  const r = await premiere(`
    SELECT COUNT(*) AS nb, COALESCE(SUM(quantite), 0) AS sachets,
           COALESCE(SUM(DATE(date_commande) < :jour), 0) AS retard,
           COALESCE(SUM(CASE WHEN DATE(date_commande) < :jour THEN quantite END), 0) AS sachetsRetard,
           COALESCE(SUM(id_revendeur_prise IS NOT NULL), 0) AS prises
    FROM commandes WHERE statut = 'en attente'`, { jour: aujourdhui() });
  return {
    enAttente: { nb: nombre(r.nb), sachets: nombre(r.sachets) },
    enRetard: { nb: nombre(r.retard), sachets: nombre(r.sachetsRetard) },
    prisesParRevendeur: nombre(r.prises)
  };
}

// Commandes passées pendant la période, par statut (date de la commande)
async function commandesDuMois(p) {
  const rows = await lignes(`
    SELECT statut, COUNT(*) AS nb, COALESCE(SUM(quantite), 0) AS sachets FROM commandes
    WHERE date_commande >= :debut AND date_commande < :fin GROUP BY statut`, bornes(p));
  const de = st => { const x = rows.find(r => r.statut === st) || {}; return { nb: nombre(x.nb), sachets: nombre(x.sachets) }; };
  return {
    total: { nb: rows.reduce((t, r) => t + nombre(r.nb), 0), sachets: rows.reduce((t, r) => t + nombre(r.sachets), 0) },
    livrees: de('livrée'), enAttente: de('en attente'), annulees: de('annulée')
  };
}

// Réservations à ce jour : pas encore livrées, dont la date de livraison prévue est passée
async function reservationsAujourdhui() {
  const r = await premiere(`
    SELECT COUNT(*) AS nb, COALESCE(SUM(qte), 0) AS sachets,
           COALESCE(SUM(date_livraison < :jour), 0) AS retard,
           COALESCE(SUM(CASE WHEN date_livraison < :jour THEN qte END), 0) AS sachetsRetard
    FROM reservations r WHERE r.is_livre = 0 AND ${RESERVATION_VALIDE}`, { jour: aujourdhui() });
  return { aLivrer: { nb: nombre(r.nb), sachets: nombre(r.sachets) }, enRetard: { nb: nombre(r.retard), sachets: nombre(r.sachetsRetard) } };
}

// Réservations prises pendant la période (date de création) et celles déjà livrées
async function reservationsDuMois(p) {
  const r = await premiere(`
    SELECT COUNT(*) AS nb, COALESCE(SUM(qte), 0) AS sachets, COALESCE(SUM(qte * prix_unitaire), 0) AS montant,
           COALESCE(SUM(is_livre = 1), 0) AS livrees
    FROM reservations r WHERE r.createdAt >= :debut AND r.createdAt < :fin AND ${RESERVATION_VALIDE}`, bornes(p));
  return { nb: nombre(r.nb), sachets: nombre(r.sachets), montant: nombre(r.montant), livrees: nombre(r.livrees) };
}

// Tournées à ce jour : préparées (feuille imprimée), parties pas encore rentrées, dont parties avant aujourd'hui
async function tourneesAujourdhui() {
  const r = await premiere(`
    SELECT COALESCE(SUM(statut = 'preparee'), 0) AS preparees, COALESCE(SUM(statut = 'partie'), 0) AS parties,
           COALESCE(SUM(statut = 'partie' AND date_tournee < :jour), 0) AS partiesAvant
    FROM tournees`, { jour: aujourdhui() });
  return { preparees: nombre(r.preparees), parties: nombre(r.parties), partiesAvantAujourdhui: nombre(r.partiesAvant) };
}

// Tournées rentrées pendant la période (date de la tournée) : chargé, ramené, livré = chargé − ramené
async function tourneesDuMois(p) {
  const r = await premiere(`
    SELECT COUNT(DISTINCT t.id) AS nb, COALESCE(SUM(l.quantite_chargee), 0) AS charge, COALESCE(SUM(l.quantite_ramenee), 0) AS ramene
    FROM tournees t LEFT JOIN tournee_lignes l ON l.id_tournee = t.id
    WHERE t.statut = 'rentree' AND t.date_tournee >= :debut AND t.date_tournee < :fin`, bornes(p));
  const charge = nombre(r.charge);
  const ramene = nombre(r.ramene);
  return { rentrees: nombre(r.nb), charge, ramene, livre: charge - ramene };
}

// Cartes clients à ce jour : sachets déjà payés que l'usine doit encore (somme des soldes)
async function cartesAujourdhui() {
  const [c, f] = await Promise.all([
    premiere(`SELECT COALESCE(SUM(actif = 1), 0) AS actives, COALESCE(SUM(solde_sachets), 0) AS du,
                     COUNT(DISTINCT CASE WHEN solde_sachets > 0 THEN id_client END) AS clients
              FROM cartes WHERE type = 'client'`),
    premiere('SELECT COUNT(*) AS nb FROM membres_famille WHERE actif = 1')
  ]);
  return { cartesActives: nombre(c.actives), sachetsDus: nombre(c.du), clientsAvecSolde: nombre(c.clients), membresActifs: nombre(f.nb) };
}

// Cartes clients sur la période : sachets chargés (achetés d'avance) et retirés, annulations déduites
async function cartesDuMois(p) {
  const rows = await lignes(`
    SELECT m.type, COALESCE(SUM(m.quantite), 0) AS sachets FROM carte_mouvements m
    JOIN cartes c ON c.id = m.id_carte AND c.type = 'client'
    WHERE m.type IN ('chargement', 'retrait') AND ${PAS_ANNULEE}
      AND m.date_operation >= :debut AND m.date_operation < :fin
    GROUP BY m.type`, bornes(p));
  const de = t => nombre((rows.find(r => r.type === t) || {}).sachets);
  return { charges: de('chargement'), retires: de('retrait') };
}

// Famille sur la période : mêmes chiffres que la page « Statistiques de la famille » (services/statsFamille.js)
async function familleDuMois(p) {
  const r = bornes(p);
  return statsFamille.tableau({ debut: r.debut, fin: ajouterJours(r.fin, -1) });
}

// Bloc « Commandes, réservations, tournées et cartes »
async function commandesTourneesCartes(p) {
  const [cJour, cMois, rJour, rMois, tJour, tMois, kJour, kMois, famille] = await Promise.all([
    commandesAujourdhui(), commandesDuMois(p), reservationsAujourdhui(), reservationsDuMois(p),
    tourneesAujourdhui(), tourneesDuMois(p), cartesAujourdhui(), cartesDuMois(p), familleDuMois(p)
  ]);
  return {
    commandes: { aujourdhui: cJour, periode: cMois },
    reservations: { aujourdhui: rJour, periode: rMois },
    tournees: { aujourdhui: tJour, periode: tMois },
    cartes: { aujourdhui: kJour, periode: kMois },
    famille: famille.total
  };
}

// ── Points d'attention en haut de page (refonte F6) ─────────────────────────
// Calculés à partir des chiffres déjà chargés pour la page (aucune requête en plus). Chaque point ouvre le détail
// du bloc concerné. Rouge = à traiter vite ; orange = à surveiller. Les rouges d'abord.
const fmtNb = n => Math.round(Number(n) || 0).toLocaleString('fr-FR');

function pointsAttentionHaut({ attention, stock, revendeursCaisse, commandesTourneesCartes, libellePeriode: periodeTexte }) {
  const points = [];
  const ajouter = (condition, niveau, texte, detail) => { if (condition) points.push({ niveau, texte, detail }); };

  if (stock && stock.actif) {
    const d = stock.aCeJour.disponible;
    ajouter(d < 0, 'rouge', `Stock d'eau : ${fmtNb(-d)} sachets vendus de plus que ce qu'il y a à l'usine (disponible négatif)`, 'stock');
    const vieux = stock.bons.tranches.find(t => t.cle === 'rouge');
    ajouter(vieux && vieux.nb > 0, 'orange', `${fmtNb(vieux && vieux.nb)} bon(s) non soldé(s) depuis ${STOCK.ancienneteRouge} jours ou plus (${fmtNb(vieux && vieux.reste)} sachets)`, 'bons');
    const inv = stock.inventaire;
    ajouter(!inv, 'orange', 'Aucun inventaire du stock d’eau n’a encore été fait', 'inventaires');
    ajouter(inv && inv.enRetard, 'orange', `Dernier inventaire il y a ${fmtNb(inv && inv.joursDepuis)} jours (rappel tous les ${STOCK.rappelInventaireJours} jours)`, 'inventaires');
  }

  const anciennes = (attention.nonSoldees || []).find(t => t.cle === 'anciennes');
  ajouter(anciennes && anciennes.nb > 0, 'orange', `${fmtNb(anciennes && anciennes.nb)} vente(s) non soldée(s) depuis plus de 30 jours (${fmtNb(anciennes && anciennes.reste)} F)`, 'nonSoldees');

  const rv = revendeursCaisse.revendeurs;
  const cs = revendeursCaisse.caisse;
  ajouter(cs.ecarts.manque > 0, 'rouge', `Caisse : ${fmtNb(cs.ecarts.manque)} F de manque à la réception des remises en ${periodeTexte}`, 'ecarts');
  ajouter(cs.aCloturer.nb > 0, 'orange', `Caisse : ${fmtNb(cs.aCloturer.nb)} journée(s) encaissée(s) pas encore clôturée(s) (${fmtNb(cs.aCloturer.montant)} F)`, 'caisse');
  ajouter(cs.remisesEnAttente.nb > 0, 'orange', `Caisse : ${fmtNb(cs.remisesEnAttente.nb)} remise(s) d’argent en attente d’acceptation (${fmtNb(cs.remisesEnAttente.montant)} F)`, 'caisse');
  const nbDecisions = rv.aTraiter.ventesAValider.nb + rv.aTraiter.envoisRefuses + rv.aTraiter.aVerifier.total;
  ajouter(nbDecisions > 0, 'orange', `Revendeurs : ${fmtNb(nbDecisions)} décision(s) en attente (ventes à valider, envois refusés, à vérifier)`, 'revendeursATraiter');
  ajouter(rv.aujourdhui.retoursAFaire > 0, 'orange', `Revendeurs : ${fmtNb(rv.aujourdhui.retoursAFaire)} retour(s) du soir pas encore fait(s)`, 'revendeursJour');

  const ct = commandesTourneesCartes;
  ajouter(ct.tournees.aujourdhui.partiesAvantAujourdhui > 0, 'rouge', `${fmtNb(ct.tournees.aujourdhui.partiesAvantAujourdhui)} tournée(s) partie(s) avant aujourd’hui et pas encore rentrée(s)`, 'tournees');
  ajouter(ct.commandes.aujourdhui.enRetard.nb > 0, 'orange', `${fmtNb(ct.commandes.aujourdhui.enRetard.nb)} commande(s) en retard (${fmtNb(ct.commandes.aujourdhui.enRetard.sachets)} sachets)`, 'commandes');
  ajouter(ct.reservations.aujourdhui.enRetard.nb > 0, 'orange', `${fmtNb(ct.reservations.aujourdhui.enRetard.nb)} réservation(s) dont la date de livraison est passée`, 'reservations');

  return [...points.filter(x => x.niveau === 'rouge'), ...points.filter(x => x.niveau === 'orange')];
}

// ── Détail d'une carte (modale) : des totaux et une liste courte, jamais ligne par ligne ─────────────

const TOP = 10;
// Le client « Anonyme » regroupe les clients de passage
const nomClient = `CASE WHEN v.id_client = ${ID_CLIENT_ANONYME} THEN 'Clients de passage (Anonyme)'
  ELSE TRIM(CONCAT(COALESCE(c.nom, ''), ' ', COALESCE(c.prenom, ''))) END`;

// Forme commune : { titre, sousTitre, totaux: [{ libelle, valeur, unite }], liste: { titre, colonnes, lignes } | null }
const DETAILS = {
  // Chiffre d'affaires du mois : par type de vente, et les 10 premiers clients
  async ca(p) {
    const r = bornes(p);
    const [parType, clients] = await Promise.all([
      lignes('SELECT type_vente, COUNT(*) AS nb, SUM(montant) AS total FROM ventes WHERE date_vente >= :debut AND date_vente < :fin GROUP BY type_vente ORDER BY total DESC', r),
      lignes(`SELECT ${nomClient} AS client, COUNT(*) AS nb, SUM(v.montant) AS total
              FROM ventes v LEFT JOIN clients c ON c.id = v.id_client
              WHERE v.date_vente >= :debut AND v.date_vente < :fin
              GROUP BY v.id_client, c.nom, c.prenom ORDER BY total DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Chiffre d’affaires',
      totaux: parType.map(t => ({ libelle: `${libelleTypeVente(t.type_vente)} (${nombre(t.nb)} ventes)`, valeur: nombre(t.total), unite: 'F' })),
      liste: { titre: `Les ${TOP} premiers clients`, colonnes: ['Client', 'Ventes', 'Montant (F)'], lignes: clients.map(c => [c.client || '—', nombre(c.nb), nombre(c.total)]) }
    };
  },

  // Encaissé du mois : par personne qui a encaissé
  async encaisse(p) {
    const r = bornes(p);
    const parPersonne = await lignes(`
      SELECT COALESCE(NULLIF(TRIM(u.nom), ''), u.login, 'Inconnu') AS personne, u.profil, COUNT(*) AS nb, SUM(pa.montant) AS total
      FROM paiements pa LEFT JOIN users u ON u.id = pa.id_user
      WHERE pa.date >= :debut AND pa.date < :fin
      GROUP BY pa.id_user, u.nom, u.login, u.profil ORDER BY total DESC LIMIT ${TOP}`, r);
    const total = parPersonne.reduce((s, x) => s + nombre(x.total), 0);
    return {
      titre: 'Encaissé',
      totaux: [{ libelle: 'Total encaissé', valeur: total, unite: 'F' }],
      liste: { titre: 'Par personne qui a encaissé', colonnes: ['Personne', 'Profil', 'Paiements', 'Montant (F)'], lignes: parPersonne.map(x => [x.personne, x.profil || '—', nombre(x.nb), nombre(x.total)]) }
    };
  },

  // Dépenses validées du mois : par catégorie
  async depenses(p) {
    const r = bornes(p);
    const parCategorie = await lignes(`
      SELECT COALESCE(t.libelle, 'Sans catégorie') AS categorie, COUNT(*) AS nb, SUM(d.montant_depense) AS total
      FROM depenses d LEFT JOIN type_depenses t ON t.id = d.id_type_depense
      WHERE d.isValid = 1 AND d.date_depense >= :debut AND d.date_depense < :fin
      GROUP BY d.id_type_depense, t.libelle ORDER BY total DESC LIMIT ${TOP}`, r);
    const [validees, attente] = await Promise.all([
      premiere('SELECT COALESCE(SUM(montant_depense), 0) AS total FROM depenses WHERE isValid = 1 AND date_depense >= :debut AND date_depense < :fin', r),
      premiere('SELECT COUNT(*) AS nb, COALESCE(SUM(montant_depense), 0) AS total FROM depenses WHERE (isValid = 0 OR isValid IS NULL) AND date_depense >= :debut AND date_depense < :fin', r)
    ]);
    return {
      titre: 'Dépenses validées',
      totaux: [
        { libelle: 'Dépenses validées', valeur: nombre(validees.total), unite: 'F' },
        { libelle: `Pas encore validées (${nombre(attente.nb)}), non comptées`, valeur: nombre(attente.total), unite: 'F' }
      ],
      liste: { titre: 'Par catégorie', colonnes: ['Catégorie', 'Dépenses', 'Montant (F)'], lignes: parCategorie.map(x => [x.categorie, nombre(x.nb), nombre(x.total)]) }
    };
  },

  // Salaires du mois : salaire dû, avances (crédit) et gratifications
  async salaires(p) {
    const r = await premiere(`
      SELECT COUNT(*) AS agents, COALESCE(SUM(montant_salaire), 0) AS salaire, COALESCE(SUM(montant_credit), 0) AS credit,
             COALESCE(SUM(montant_gratification), 0) AS gratification
      FROM salaires WHERE mois = :mois AND annee = :annee`, p);
    return {
      titre: 'Salaires',
      totaux: [
        { libelle: 'Agents payés', valeur: nombre(r.agents), unite: '' },
        { libelle: 'Salaires dus', valeur: nombre(r.salaire), unite: 'F' },
        { libelle: 'Crédits', valeur: nombre(r.credit), unite: 'F' },
        { libelle: 'Gratifications', valeur: nombre(r.gratification), unite: 'F' }
      ],
      liste: null
    };
  },

  // Sachets produits du mois : total, moyenne, les 10 meilleurs jours
  async produits(p) {
    const r = bornes(p);
    const jours = await lignes(`
      SELECT DATE_FORMAT(date_production, '%d/%m/%Y') AS jour, SUM(quantite) AS total FROM stock_sachet_entrees
      WHERE date_production >= :debut AND date_production < :fin AND ${PAS_UNE_RESTITUTION}
      GROUP BY date_production ORDER BY total DESC`, r);
    const total = jours.reduce((s, j) => s + nombre(j.total), 0);
    return {
      titre: 'Sachets produits',
      totaux: [
        { libelle: 'Total produit', valeur: total, unite: 'sachets' },
        { libelle: 'Jours de production', valeur: jours.length, unite: '' },
        { libelle: 'Moyenne par jour de production', valeur: jours.length ? Math.round(total / jours.length) : 0, unite: 'sachets' }
      ],
      liste: { titre: `Les ${TOP} meilleurs jours`, colonnes: ['Jour', 'Sachets'], lignes: jours.slice(0, TOP).map(j => [j.jour, nombre(j.total)]) }
    };
  },

  // Sachets vendus du mois : par type de vente, et les 10 premiers clients
  async vendus(p) {
    const r = bornes(p);
    const [parType, clients] = await Promise.all([
      lignes('SELECT type_vente, SUM(quantite) AS total FROM ventes WHERE date_vente >= :debut AND date_vente < :fin GROUP BY type_vente ORDER BY total DESC', r),
      lignes(`SELECT ${nomClient} AS client, SUM(v.quantite) AS total
              FROM ventes v LEFT JOIN clients c ON c.id = v.id_client
              WHERE v.date_vente >= :debut AND v.date_vente < :fin
              GROUP BY v.id_client, c.nom, c.prenom ORDER BY total DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Sachets vendus',
      totaux: parType.map(t => ({ libelle: libelleTypeVente(t.type_vente), valeur: nombre(t.total), unite: 'sachets' })),
      liste: { titre: `Les ${TOP} premiers clients`, colonnes: ['Client', 'Sachets'], lignes: clients.map(c => [c.client || '—', nombre(c.total)]) }
    };
  },

  // Résultat du mois : le calcul, ligne par ligne
  async resultat(p) {
    const c = await chiffresDuMois(p);
    return {
      titre: 'Résultat (indication)',
      totaux: [
        { libelle: 'Encaissé', valeur: c.encaisse, unite: 'F' },
        { libelle: '− Dépenses validées', valeur: c.depenses, unite: 'F' },
        { libelle: '− Salaires', valeur: c.salaires, unite: 'F' },
        { libelle: '= Résultat', valeur: c.resultat, unite: 'F' }
      ],
      liste: null,
      note: 'Indication seulement, pas une comptabilité : les achats non saisis en dépenses n’y sont pas.'
    };
  },

  // Ventes non soldées à ce jour : par ancienneté, et les 10 plus anciennes
  async nonSoldees() {
    const [tranches, anciennes] = await Promise.all([
      ventesNonSoldees(),
      lignes(`
        SELECT ${nomClient} AS client, DATE_FORMAT(v.date_vente, '%d/%m/%Y') AS jour, DATEDIFF(:jour, v.date_vente) AS age,
               GREATEST(v.montant - COALESCE(p.paye, 0), 0) AS reste
        ${SQL_NON_SOLDEES}
        ORDER BY v.date_vente ASC, v.id ASC LIMIT ${TOP}`, { jour: aujourdhui() })
    ]);
    return {
      titre: 'Ventes non soldées (à ce jour)',
      totaux: tranches.map(t => ({ libelle: `${t.libelle} (${t.nb} ventes)`, valeur: t.reste, unite: 'F' })),
      liste: { titre: `Les ${TOP} plus anciennes`, colonnes: ['Client', 'Date de la vente', 'Jours', 'Reste (F)'], lignes: anciennes.map(a => [a.client || '—', a.jour, nombre(a.age), nombre(a.reste)]) }
    };
  },

  // Ventes annulées pendant la période : total et les 10 plus grosses
  async annulees(p) {
    const r = bornes(p);
    const [total, grosses] = await Promise.all([
      ventesAnnulees(p),
      lignes(`
        SELECT ${nomClient} AS client, DATE_FORMAT(v.date_vente, '%d/%m/%Y') AS jour, v.montant, v.observation
        FROM ventes_annuler v LEFT JOIN clients c ON c.id = v.id_client
        WHERE DATE(v.createdAt) >= :debut AND DATE(v.createdAt) < :fin
        ORDER BY v.montant DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Ventes annulées',
      totaux: [
        { libelle: 'Ventes annulées', valeur: total.nb, unite: '' },
        { libelle: 'Montant annulé', valeur: total.montant, unite: 'F' }
      ],
      liste: { titre: `Les ${TOP} plus grosses`, colonnes: ['Client', 'Date de la vente', 'Montant (F)', 'Motif'], lignes: grosses.map(g => [g.client || '—', g.jour, nombre(g.montant), g.observation || '—']) }
    };
  },

  // Stock d'eau à ce jour : d'où vient le stock physique, et ce qui est déjà vendu (engagé) par origine
  async stock() {
    const d = await stockEau.detailStocks();
    const m = d.mouvements;
    return {
      titre: 'Stock d’eau (à ce jour)',
      totaux: [
        { libelle: 'Production et entrées', valeur: d.entrees, unite: 'sachets' },
        { libelle: '− Sorties de l’ancien système', valeur: d.sortiesAncien, unite: 'sachets' },
        { libelle: '− Retirés à l’usine', valeur: -m.enlevement, unite: 'sachets' },
        { libelle: '+ Retours', valeur: m.retour, unite: 'sachets' },
        { libelle: '− Pertes et casse', valeur: -m.perte, unite: 'sachets' },
        { libelle: '± Ajustements d’inventaire', valeur: m.ajustement, unite: 'sachets' },
        { libelle: '= Stock physique', valeur: d.physique, unite: 'sachets' },
        { libelle: '− Engagé (vendu, pas encore retiré)', valeur: d.engage, unite: 'sachets' },
        { libelle: '= Disponible', valeur: d.disponible, unite: 'sachets' }
      ],
      liste: { titre: 'Engagé par origine', colonnes: ['Origine', 'Bons', 'Sachets'], lignes: d.engageParOrigine.map(o => [libelleOrigine(o.origine_type), o.nb_bons, o.reste]) },
      note: d.disponible < 0 ? 'Disponible négatif : il a été vendu plus de sachets qu’il n’en reste à l’usine.' : undefined
    };
  },

  // Bons non soldés à ce jour : par ancienneté, et les 10 plus anciens
  async bons() {
    const [b, anciens] = await Promise.all([
      bonsNonSoldes(),
      lignes(`
        SELECT ${nomBeneficiaire} AS client, b.origine_type, DATE_FORMAT(b.date_bon, '%d/%m/%Y') AS jour,
               DATEDIFF(:jour, b.date_bon) AS age, b.quantite_due - b.quantite_enlevee AS reste
        ${SQL_BONS_OUVERTS}
        ORDER BY b.date_bon ASC, b.id ASC LIMIT ${TOP}`, { jour: aujourdhui() })
    ]);
    return {
      titre: 'Bons non soldés (à ce jour)',
      totaux: [
        ...b.tranches.map(t => ({ libelle: `${t.libelle} (${t.nb} bons)`, valeur: t.reste, unite: 'sachets' })),
        { libelle: `Total (${b.nb} bons)`, valeur: b.reste, unite: 'sachets' }
      ],
      liste: { titre: `Les ${TOP} plus anciens`, colonnes: ['Client', 'Origine', 'Date du bon', 'Jours', 'Reste (sachets)'], lignes: anciens.map(a => [a.client || '—', libelleOrigine(a.origine_type), a.jour, nombre(a.age), nombre(a.reste)]) }
    };
  },

  // Mouvements du stock de la période ; pertes regroupées par motif (sans les annulations de perte)
  async mouvements(p) {
    const r = bornes(p);
    const [m, parMotif] = await Promise.all([
      mouvementsDuMois(p),
      lignes(`
        SELECT SUBSTRING_INDEX(COALESCE(motif, 'Sans motif'), ' — ', 1) AS motif, COUNT(*) AS nb, -SUM(quantite) AS total
        FROM mouvements_stock
        WHERE type = 'perte' AND id_mouvement_annule IS NULL AND date_operation >= :debut AND date_operation < :fin
        GROUP BY SUBSTRING_INDEX(COALESCE(motif, 'Sans motif'), ' — ', 1) ORDER BY total DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Mouvements du stock',
      totaux: [
        { libelle: 'Retirés à l’usine', valeur: m.retraits, unite: 'sachets' },
        { libelle: 'Retours', valeur: m.retours, unite: 'sachets' },
        { libelle: 'Pertes et casse (annulations déduites)', valeur: m.pertes, unite: 'sachets' },
        { libelle: 'Ajustements d’inventaire', valeur: m.ajustements, unite: 'sachets' }
      ],
      liste: { titre: 'Pertes par motif', colonnes: ['Motif', 'Pertes', 'Sachets'], lignes: parMotif.map(x => [x.motif, nombre(x.nb), nombre(x.total)]) }
    };
  },

  // Inventaires : le dernier, et les 10 derniers comptages
  async inventaires() {
    const [dernier, derniers] = await Promise.all([
      dernierInventaire(),
      lignes(`SELECT DATE_FORMAT(date_inventaire, '%d/%m/%Y') AS date, stock_compte, stock_calcule, ecart
              FROM inventaires ORDER BY date_inventaire DESC, id DESC LIMIT ${TOP}`)
    ]);
    return {
      titre: 'Inventaires',
      totaux: dernier ? [
        { libelle: `Dernier comptage (${dernier.date})`, valeur: dernier.compte, unite: 'sachets' },
        { libelle: 'Stock calculé ce jour-là', valeur: dernier.calcule, unite: 'sachets' },
        { libelle: 'Écart', valeur: dernier.ecart, unite: 'sachets' },
        { libelle: 'Jours depuis', valeur: dernier.joursDepuis, unite: '' }
      ] : [],
      liste: { titre: `Les ${TOP} derniers comptages`, colonnes: ['Date', 'Compté', 'Calculé', 'Écart'], lignes: derniers.map(i => [i.date, nombre(i.stock_compte), nombre(i.stock_calcule), nombre(i.ecart)]) },
      note: dernier ? (dernier.enRetard ? `Plus de ${dernier.rappelJours} jours sans inventaire : un comptage est conseillé chaque semaine.` : undefined) : 'Aucun inventaire enregistré.'
    };
  },

  // Revendeurs aujourd'hui : la journée de chacun
  async revendeursJour() {
    const [j, liste] = await Promise.all([
      revendeursAujourdhui(),
      lignes(`
        SELECT ${nomUser('u')} AS revendeur, jr.statut,
               COALESCE(SUM(CASE WHEN c.statut = 'chargee' THEN c.quantite + COALESCE(c.bonus, 0) END), 0) AS charge,
               SUM(CASE WHEN c.statut IN ('demandee', 'validee') THEN 1 ELSE 0 END) AS demandes
        FROM journees_revendeur jr
        JOIN users u ON u.id = jr.id_user
        LEFT JOIN chargements_revendeur c ON c.id_journee = jr.id
        WHERE jr.date_journee = :jour
        GROUP BY jr.id, u.nom, u.login, jr.statut
        ORDER BY charge DESC LIMIT ${TOP}`, { jour: aujourdhui() })
    ]);
    const STATUTS = { ouverte: 'Ouverte', cloturee: 'Clôturée (retour à faire)', controlee: 'Terminée' };
    return {
      titre: 'Revendeurs aujourd’hui',
      totaux: [
        { libelle: 'Journées ouvertes', valeur: j.journeesOuvertes, unite: '' },
        { libelle: 'Sachets chargés aujourd’hui (bonus compris)', valeur: j.charges, unite: 'sachets' },
        { libelle: 'Demandes de chargement en attente', valeur: j.demandesEnAttente, unite: '' },
        { libelle: 'Retours du soir à faire (tous les jours)', valeur: j.retoursAFaire, unite: '' }
      ],
      liste: { titre: 'Journées du jour', colonnes: ['Revendeur', 'Journée', 'Chargé (sachets)', 'Demandes en attente'], lignes: liste.map(x => [x.revendeur, STATUTS[x.statut] || x.statut, nombre(x.charge), nombre(x.demandes)]) }
    };
  },

  // Revendeurs sur la période : les totaux, et le détail par revendeur
  async revendeursPeriode(p) {
    const r = bornes(p);
    const [m, parRevendeur] = await Promise.all([
      revendeursDuMois(p),
      lignes(`
        SELECT ${nomUser('u')} AS revendeur, COUNT(*) AS journees, SUM(rr.vendu) AS vendu, SUM(rr.dette) AS dette
        FROM retours_revendeur rr
        JOIN journees_revendeur j ON j.id = rr.id_journee
        JOIN users u ON u.id = j.id_user
        WHERE j.date_journee >= :debut AND j.date_journee < :fin
        GROUP BY j.id_user, u.nom, u.login ORDER BY vendu DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Revendeurs',
      totaux: [
        { libelle: `Journées terminées (retour du soir fait)`, valeur: m.journees, unite: '' },
        { libelle: 'Chargé (bonus compris)', valeur: m.charge, unite: 'sachets' },
        { libelle: 'Vendu', valeur: m.vendu, unite: 'sachets' },
        { libelle: 'Ramené (bonus compris)', valeur: m.ramene, unite: 'sachets' },
        { libelle: 'Dette constatée au retour', valeur: m.dette, unite: 'sachets' },
        { libelle: 'Ventes validées des revendeurs', valeur: m.ca, unite: 'F' },
        { libelle: 'Encaissé par les revendeurs', valeur: m.encaisse, unite: 'F' }
      ],
      liste: { titre: 'Par revendeur', colonnes: ['Revendeur', 'Journées', 'Vendu (sachets)', 'Dette (sachets)'], lignes: parRevendeur.map(x => [x.revendeur, nombre(x.journees), nombre(x.vendu), nombre(x.dette)]) }
    };
  },

  // Ce qui attend une décision : ventes à valider (par revendeur), envois refusés, « À vérifier »
  async revendeursATraiter() {
    const [t, parRevendeur] = await Promise.all([
      revendeursATraiter(),
      lignes(`
        SELECT ${nomUser('u')} AS revendeur, COUNT(*) AS nb, SUM(v.montant) AS montant, DATE_FORMAT(MIN(v.date_vente), '%d/%m/%Y') AS depuis
        FROM ventes_tmp v JOIN users u ON u.id = v.user
        WHERE v.is_sync = 0
        GROUP BY v.user, u.nom, u.login ORDER BY MIN(v.date_vente) ASC LIMIT ${TOP}`)
    ]);
    const v = t.aVerifier;
    return {
      titre: 'Revendeurs : à traiter',
      totaux: [
        { libelle: `Ventes en attente de validation (${t.ventesAValider.nb})`, valeur: t.ventesAValider.montant, unite: 'F' },
        { libelle: 'Envois refusés en attente de décision', valeur: t.envoisRefuses, unite: '' },
        { libelle: 'À vérifier : anomalies de retour du soir', valeur: v.retours, unite: '' },
        { libelle: 'À vérifier : clôtures de secours', valeur: v.secours, unite: '' },
        { libelle: 'À vérifier : anomalies de l’application usine', valeur: v.scans, unite: '' },
        { libelle: 'À vérifier : commandes livrées après libération', valeur: v.commandes, unite: '' },
        { libelle: 'À vérifier : envois forcés', valeur: v.forces, unite: '' }
      ],
      liste: { titre: 'Ventes en attente, par revendeur', colonnes: ['Revendeur', 'Ventes', 'Montant (F)', 'Depuis le'], lignes: parRevendeur.map(x => [x.revendeur, nombre(x.nb), nombre(x.montant), x.depuis]) }
    };
  },

  // Caisse à ce jour : journées à clôturer par personne, remises en attente, chez qui est l'argent
  async caisse() {
    const [c, parPersonne, detenu] = await Promise.all([
      caisseAujourdhui(),
      lignes(`
        SELECT ${nomUser('u2')} AS personne, u2.profil, COUNT(*) AS jours, SUM(j.montant) AS montant, DATE_FORMAT(MIN(j.date), '%d/%m/%Y') AS depuis
        FROM ${SQL_JOURNEES_ENCAISSEES} JOIN users u2 ON u2.id = j.id_user
        WHERE ${PAS_CLOTUREE}
        GROUP BY j.id_user, u2.nom, u2.login, u2.profil ORDER BY montant DESC LIMIT ${TOP}`, paramsACloturer()),
      lignes(`
        SELECT ${nomUser('u')} AS personne, u.profil, SUM(cj.montant_detenu) AS montant
        FROM caisse_journees cj JOIN users u ON u.id = cj.id_detenteur
        GROUP BY cj.id_detenteur, u.nom, u.login, u.profil HAVING SUM(cj.montant_detenu) > 0
        ORDER BY montant DESC LIMIT ${TOP}`)
    ]);
    return {
      titre: 'Caisse (à ce jour)',
      totaux: [
        { libelle: `Journées encaissées pas encore clôturées (${c.aCloturer.nb})`, valeur: c.aCloturer.montant, unite: 'F' },
        { libelle: `Remises en attente d’acceptation (${c.remisesEnAttente.nb})`, valeur: c.remisesEnAttente.montant, unite: 'F' },
        ...detenu.map(d => ({ libelle: `Argent clôturé détenu par ${d.personne} (${d.profil})`, valeur: nombre(d.montant), unite: 'F' }))
      ],
      liste: { titre: 'Journées à clôturer, par personne', colonnes: ['Personne', 'Profil', 'Jours', 'Montant (F)', 'Depuis le'], lignes: parPersonne.map(x => [x.personne, x.profil, nombre(x.jours), nombre(x.montant), x.depuis]) }
    };
  },

  // Écarts constatés à la réception des remises pendant la période
  async ecarts(p) {
    const r = bornes(p);
    const [c, liste] = await Promise.all([
      ecartsDuMois(p),
      lignes(`
        SELECT ${nomUser('e')} AS expediteur, DATE_FORMAT(cj.date, '%d/%m/%Y') AS jour, l.montant_attendu, l.montant_remis,
               l.montant_attendu - l.montant_remis AS ecart, l.commentaire_ecart
        FROM caisse_remise_lignes l
        JOIN caisse_remises cr ON cr.id = l.id_remise
        JOIN caisse_journees cj ON cj.id = l.id_journee
        JOIN users e ON e.id = cr.id_expediteur
        WHERE cr.statut = 'recue' AND ABS(l.montant_attendu - l.montant_remis) >= 0.01
          AND cr.date_reponse >= :debut AND cr.date_reponse < :fin
        ORDER BY ABS(l.montant_attendu - l.montant_remis) DESC LIMIT ${TOP}`, r)
    ]);
    return {
      titre: 'Écarts de caisse',
      totaux: [
        { libelle: 'Remises reçues avec un écart', valeur: c.nb, unite: '' },
        { libelle: 'Manque total (attendu − remis)', valeur: c.manque, unite: 'F' }
      ],
      liste: { titre: `Les ${TOP} plus gros écarts`, colonnes: ['Remis par', 'Journée du', 'Attendu (F)', 'Remis (F)', 'Écart (F)', 'Commentaire'], lignes: liste.map(x => [x.expediteur, x.jour, nombre(x.montant_attendu), nombre(x.montant_remis), nombre(x.ecart), x.commentaire_ecart || '—']) }
    };
  },

  // Commandes en attente à ce jour : les plus anciennes d'abord
  async commandes() {
    const jour = aujourdhui();
    const [c, liste] = await Promise.all([
      commandesAujourdhui(),
      lignes(`
        SELECT ${nomClientCommande} AS client, DATE_FORMAT(co.date_commande, '%d/%m/%Y') AS date, co.quantite,
               GREATEST(DATEDIFF(:jour, DATE(co.date_commande)), 0) AS retard,
               CASE WHEN co.id_revendeur_prise IS NULL THEN '—' ELSE ${nomUser('u')} END AS prise
        FROM commandes co
        LEFT JOIN clients c ON c.id = co.id_client
        LEFT JOIN users u ON u.id = co.id_revendeur_prise
        WHERE co.statut = 'en attente'
        ORDER BY co.date_commande ASC, co.id ASC LIMIT ${TOP}`, { jour })
    ]);
    return {
      titre: 'Commandes en attente',
      totaux: [
        { libelle: `Commandes en attente (${c.enAttente.nb})`, valeur: c.enAttente.sachets, unite: 'sachets' },
        { libelle: `Dont en retard (${c.enRetard.nb})`, valeur: c.enRetard.sachets, unite: 'sachets' },
        { libelle: 'Prises par un revendeur', valeur: c.prisesParRevendeur, unite: '' }
      ],
      liste: { titre: `Les ${TOP} plus anciennes`, colonnes: ['Client', 'Commandée le', 'Sachets', 'Jours de retard', 'Prise par'], lignes: liste.map(x => [x.client || '—', x.date, nombre(x.quantite), nombre(x.retard), x.prise]) }
    };
  },

  // Commandes passées pendant la période : par statut, et les clients qui ont le plus commandé
  async commandesPeriode(p) {
    const [c, clients] = await Promise.all([
      commandesDuMois(p),
      lignes(`
        SELECT ${nomClientCommande} AS client, COUNT(*) AS nb, SUM(co.quantite) AS sachets
        FROM commandes co LEFT JOIN clients c ON c.id = co.id_client
        WHERE co.statut <> 'annulée' AND co.date_commande >= :debut AND co.date_commande < :fin
        GROUP BY co.id_client, c.nom, c.prenom ORDER BY sachets DESC LIMIT ${TOP}`, bornes(p))
    ]);
    return {
      titre: 'Commandes',
      totaux: [
        { libelle: `Commandes passées (${c.total.nb})`, valeur: c.total.sachets, unite: 'sachets' },
        { libelle: `Livrées (${c.livrees.nb})`, valeur: c.livrees.sachets, unite: 'sachets' },
        { libelle: `Encore en attente (${c.enAttente.nb})`, valeur: c.enAttente.sachets, unite: 'sachets' },
        { libelle: `Annulées (${c.annulees.nb})`, valeur: c.annulees.sachets, unite: 'sachets' }
      ],
      liste: { titre: `Les ${TOP} clients qui ont le plus commandé`, colonnes: ['Client', 'Commandes', 'Sachets'], lignes: clients.map(x => [x.client || '—', nombre(x.nb), nombre(x.sachets)]) },
      note: 'Commandes comptées à leur date de commande ; les quantités sont celles commandées.'
    };
  },

  // Réservations pas encore livrées à ce jour : les plus anciennes dates de livraison d'abord
  async reservations() {
    const jour = aujourdhui();
    const [r, liste] = await Promise.all([
      reservationsAujourdhui(),
      lignes(`
        SELECT r.nom_prenom, DATE_FORMAT(r.date_livraison, '%d/%m/%Y') AS date, r.qte,
               GREATEST(COALESCE(DATEDIFF(:jour, r.date_livraison), 0), 0) AS retard
        FROM reservations r WHERE r.is_livre = 0 AND ${RESERVATION_VALIDE}
        ORDER BY r.date_livraison ASC, r.id ASC LIMIT ${TOP}`, { jour })
    ]);
    return {
      titre: 'Réservations à livrer',
      totaux: [
        { libelle: `Réservations pas encore livrées (${r.aLivrer.nb})`, valeur: r.aLivrer.sachets, unite: 'sachets' },
        { libelle: `Dont date de livraison passée (${r.enRetard.nb})`, valeur: r.enRetard.sachets, unite: 'sachets' }
      ],
      liste: { titre: `Les ${TOP} plus anciennes`, colonnes: ['Client', 'Livraison prévue le', 'Sachets', 'Jours de retard'], lignes: liste.map(x => [x.nom_prenom || '—', x.date || '—', nombre(x.qte), nombre(x.retard)]) }
    };
  },

  // Tournées pas encore rentrées à ce jour
  async tournees() {
    const [t, liste] = await Promise.all([
      tourneesAujourdhui(),
      lignes(`
        SELECT t.code, t.type, DATE_FORMAT(t.date_tournee, '%d/%m/%Y') AS date, t.livreur, t.statut,
               COALESCE(SUM(l.quantite_prevue), 0) AS prevu
        FROM tournees t LEFT JOIN tournee_lignes l ON l.id_tournee = t.id
        WHERE t.statut IN ('preparee', 'partie')
        GROUP BY t.id, t.code, t.type, t.date_tournee, t.livreur, t.statut
        ORDER BY t.date_tournee ASC, t.id ASC LIMIT ${TOP}`)
    ]);
    const STATUTS = { preparee: 'Préparée (pas partie)', partie: 'Partie (pas rentrée)' };
    return {
      titre: 'Tournées pas encore rentrées',
      totaux: [
        { libelle: 'Parties, pas encore rentrées', valeur: t.parties, unite: '' },
        { libelle: 'Dont parties avant aujourd’hui', valeur: t.partiesAvantAujourdhui, unite: '' },
        { libelle: 'Préparées, pas encore parties', valeur: t.preparees, unite: '' }
      ],
      liste: { titre: `Les ${TOP} plus anciennes`, colonnes: ['N°', 'Type', 'Date', 'Livreur', 'État', 'Sachets prévus'], lignes: liste.map(x => [x.code, x.type === 'reservation' ? 'Réservations' : 'Commandes', x.date, x.livreur || '—', STATUTS[x.statut] || x.statut, nombre(x.prevu)]) }
    };
  },

  // Tournées rentrées pendant la période, par livreur
  async tourneesPeriode(p) {
    const [t, livreurs] = await Promise.all([
      tourneesDuMois(p),
      lignes(`
        SELECT t.livreur, COUNT(DISTINCT t.id) AS nb,
               COALESCE(SUM(l.quantite_chargee), 0) - COALESCE(SUM(l.quantite_ramenee), 0) AS livre
        FROM tournees t LEFT JOIN tournee_lignes l ON l.id_tournee = t.id
        WHERE t.statut = 'rentree' AND t.date_tournee >= :debut AND t.date_tournee < :fin
        GROUP BY t.livreur ORDER BY livre DESC LIMIT ${TOP}`, bornes(p))
    ]);
    return {
      titre: 'Tournées',
      totaux: [
        { libelle: 'Tournées rentrées', valeur: t.rentrees, unite: '' },
        { libelle: 'Chargé', valeur: t.charge, unite: 'sachets' },
        { libelle: 'Ramené', valeur: t.ramene, unite: 'sachets' },
        { libelle: 'Livré (chargé − ramené)', valeur: t.livre, unite: 'sachets' }
      ],
      liste: { titre: 'Par livreur', colonnes: ['Livreur', 'Tournées', 'Livré (sachets)'], lignes: livreurs.map(x => [x.livreur || '—', nombre(x.nb), nombre(x.livre)]) }
    };
  },

  // Cartes clients à ce jour : ce que l'usine doit encore (soldes), les plus gros soldes
  async cartes() {
    const [k, liste] = await Promise.all([
      cartesAujourdhui(),
      lignes(`
        SELECT ${nomClientCommande} AS client, k.numero, k.solde_sachets
        FROM cartes k LEFT JOIN clients c ON c.id = k.id_client
        WHERE k.type = 'client' AND k.solde_sachets > 0
        ORDER BY k.solde_sachets DESC, k.id ASC LIMIT ${TOP}`)
    ]);
    return {
      titre: 'Cartes clients (sachets payés d’avance)',
      totaux: [
        { libelle: 'Sachets dus aux clients (soldes des cartes)', valeur: k.sachetsDus, unite: 'sachets' },
        { libelle: 'Clients avec un solde', valeur: k.clientsAvecSolde, unite: '' },
        { libelle: 'Cartes clients actives', valeur: k.cartesActives, unite: '' }
      ],
      liste: { titre: `Les ${TOP} plus gros soldes`, colonnes: ['Client', 'N° de carte', 'Solde (sachets)'], lignes: liste.map(x => [x.client || '—', x.numero, nombre(x.solde_sachets)]) },
      note: 'Ces sachets sont déjà payés : l’usine les doit encore aux clients.'
    };
  },

  // Cartes clients sur la période : chargé et retiré, les clients qui ont le plus chargé
  async cartesPeriode(p) {
    const [k, clients] = await Promise.all([
      cartesDuMois(p),
      lignes(`
        SELECT ${nomClientCommande} AS client, SUM(m.quantite) AS sachets
        FROM carte_mouvements m
        JOIN cartes k ON k.id = m.id_carte AND k.type = 'client'
        LEFT JOIN clients c ON c.id = k.id_client
        WHERE m.type = 'chargement' AND ${PAS_ANNULEE} AND m.date_operation >= :debut AND m.date_operation < :fin
        GROUP BY k.id_client, c.nom, c.prenom ORDER BY sachets DESC LIMIT ${TOP}`, bornes(p))
    ]);
    return {
      titre: 'Cartes clients',
      totaux: [
        { libelle: 'Sachets chargés (achetés d’avance)', valeur: k.charges, unite: 'sachets' },
        { libelle: 'Sachets retirés avec la carte', valeur: k.retires, unite: 'sachets' }
      ],
      liste: { titre: `Les ${TOP} clients qui ont le plus chargé`, colonnes: ['Client', 'Chargé (sachets)'], lignes: clients.map(x => [x.client || '—', nombre(x.sachets)]) },
      note: 'Les opérations annulées ne comptent pas.'
    };
  },

  // Famille sur la période : mêmes chiffres que la page « Statistiques de la famille »
  async famille(p) {
    const f = await familleDuMois(p);
    const t = f.total;
    const parMembre = f.lignes.filter(l => l.donnes || l.exceptions || l.resteARemettre)
      .sort((a, b) => b.donnes - a.donnes).slice(0, TOP);
    return {
      titre: 'Famille',
      totaux: [
        { libelle: `Sachets donnés à la caisse (${t.nbBons} bon(s))`, valeur: t.donnes, unite: 'sachets' },
        { libelle: 'Remis par l’usine', valeur: t.remis, unite: 'sachets' },
        { libelle: 'Reste à remettre', valeur: t.resteARemettre, unite: 'sachets' },
        { libelle: 'Exceptions accordées', valeur: t.exceptions, unite: 'sachets' },
        { libelle: 'Valeur estimée des sachets donnés', valeur: t.valeur, unite: 'F' }
      ],
      liste: { titre: 'Par membre', colonnes: ['Membre', 'Donnés', 'Remis', 'Reste à remettre', 'Exceptions'], lignes: parMembre.map(l => [[l.membre.nom, l.membre.prenom].filter(Boolean).join(' '), l.donnes, l.remis, l.resteARemettre, l.exceptions]) },
      note: `Valeur estimée au prix de ${f.prix} F le sachet, à titre indicatif.`
    };
  },

  // Crédit clients à ce jour (ne dépend pas de la période) : les 10 plus grosses dettes
  async credit() {
    const [total, clients] = await Promise.all([
      premiere(SQL_CREDIT),
      lignes(`
        SELECT ${nomClient} AS client, COUNT(*) AS nb, SUM(GREATEST(v.montant - COALESCE(p.paye, 0), 0)) AS reste
        FROM ventes v
        LEFT JOIN (SELECT id_vente, SUM(montant) AS paye FROM paiements GROUP BY id_vente) p ON p.id_vente = v.id
        LEFT JOIN clients c ON c.id = v.id_client
        WHERE v.montant - COALESCE(p.paye, 0) > 0
        GROUP BY v.id_client, c.nom, c.prenom ORDER BY reste DESC LIMIT ${TOP}`)
    ]);
    return {
      titre: 'Crédit clients (à ce jour)',
      totaux: [
        { libelle: 'Reste à payer', valeur: nombre(total.credit), unite: 'F' },
        { libelle: 'Clients qui doivent', valeur: nombre(total.clients), unite: '' }
      ],
      liste: { titre: `Les ${TOP} plus grosses dettes`, colonnes: ['Client', 'Ventes non soldées', 'Reste (F)'], lignes: clients.map(c => [c.client || '—', nombre(c.nb), nombre(c.reste)]) }
    };
  }
};

// Les blocs qui ne dépendent pas de la période (« À ce jour »)
const SANS_PERIODE = new Set(['credit', 'nonSoldees', 'stock', 'bons', 'inventaires', 'revendeursJour', 'revendeursATraiter', 'caisse',
  'commandes', 'reservations', 'tournees', 'cartes']);

// Détail d'un bloc pour la modale ; null si le bloc n'existe pas
async function detail(bloc, p) {
  if (!Object.prototype.hasOwnProperty.call(DETAILS, bloc)) return null;
  const d = await DETAILS[bloc](p);
  return { ...d, sousTitre: SANS_PERIODE.has(bloc) ? 'À ce jour' : libellePeriode(p) };
}

module.exports = {
  NOMS_MOIS,
  periode,
  moisPrecedent,
  libellePeriode,
  anneesDisponibles,
  depuisLeDebut,
  surLaPeriode,
  meilleurMois,
  graphiques,
  topClients,
  depensesParCategorie,
  pointsAttention,
  stockEauEtBons,
  revendeursEtCaisse,
  commandesTourneesCartes,
  pointsAttentionHaut,
  detail,
  BLOCS: Object.keys(DETAILS)
};
