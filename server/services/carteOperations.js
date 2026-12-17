// Opérations de caisse avec les cartes (Étape 4) — fonctionnalité 4 : dotation de la famille.
// Dotation = un BON d'enlèvement (origine « carte_famille », au nom du membre) + une ligne « dotation » dans le relevé,
// dans la même transaction. La quantité compte comme prise DÈS le bon (pas au scan de l'usine). Pas de vente.
// Bon remis en partie par l'usine : son reste reste valable (même bon). Annulation (admin, gestionnaire) seulement
// tant que l'usine n'a rien remis : bon annulé + dotation annulée (ligne inverse). Décisions du 2026-11-27.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const comptes = require('./carteComptes');

const { sequelize, Carte, MembreFamille, BonEnlevement, CarteMouvement } = db;

class ErreurOperation extends Error {}

// Étape 4 F10 : dotation et retrait créent un bon d'enlèvement que l'usine scanne : impossible avant la bascule
const STOCK = require('../config/stock');
const MESSAGE_BONS_INACTIFS = 'Les cartes servent avec les bons d’enlèvement, qui ne sont pas encore activés : dotation et retrait impossibles pour l’instant.';
function verifierBonsActifs() {
  if (!STOCK.bonsActifs) throw new ErreurOperation(MESSAGE_BONS_INACTIFS);
}

const nomMembre = m => [m.nom, m.prenom].filter(Boolean).join(' ');

// Dote le membre de la carte : renvoie { bon, mouvement }
async function doterAvecBon({ id_carte, quantite, id_user }) {
  verifierBonsActifs();
  return sequelize.transaction(async t => {
    const carte = await Carte.findByPk(Number(id_carte) || 0, { transaction: t });
    if (!carte || carte.type !== 'famille') throw new ErreurOperation('Carte famille introuvable.');
    const membre = await MembreFamille.findByPk(carte.id_membre, { transaction: t });
    if (!membre) throw new ErreurOperation('Membre de la famille introuvable.');
    // Le bon d'abord (pour le relier à la dotation) ; si la dotation est refusée, tout est annulé (transaction)
    const bon = await stockEau.creerBon({
      origine_type: 'carte_famille',
      origine_id: membre.id,
      id_carte: carte.id,
      beneficiaire: `Famille — ${nomMembre(membre)}`,
      quantite,
      id_user,
    }, t);
    const mouvement = await comptes.doterFamille({ id_carte: carte.id, quantite, id_bon: bon.id, id_user }, t);
    return { bon, mouvement };
  });
}

// Bon de carte famille et sa dotation (pour l'impression et l'annulation)
async function bonFamille(idBon, transaction) {
  const bon = await BonEnlevement.findByPk(Number(idBon) || 0, { transaction });
  if (!bon || bon.origine_type !== 'carte_famille') throw new ErreurOperation('Bon de carte famille introuvable.');
  const carte = await Carte.findByPk(bon.id_carte, { transaction });
  const membre = await MembreFamille.findByPk(bon.origine_id, { transaction });
  const dotation = await CarteMouvement.findOne({ where: { id_bon: bon.id, type: 'dotation' }, transaction });
  return { bon, carte, membre, dotation };
}

// Annuler un bon de dotation pas encore remis : bon annulé, dotation annulée (la quantité redevient disponible)
async function annulerBonFamille({ id_bon, motif, id_user }) {
  const raison = String(motif || '').trim();
  if (!raison) throw new ErreurOperation('Indiquez le motif de l’annulation.');
  return sequelize.transaction(async t => {
    const { bon, dotation } = await bonFamille(id_bon, t);
    const verrou = await BonEnlevement.findByPk(bon.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (verrou.statut === 'annule') throw new ErreurOperation('Ce bon est déjà annulé.');
    if (verrou.quantite_enlevee > 0 || verrou.statut !== 'ouvert') {
      throw new ErreurOperation('L’usine a déjà remis des sachets sur ce bon : il ne peut plus être annulé.');
    }
    await stockEau.annulerBon(bon.id, t);
    if (dotation) await comptes.annulerMouvement({ id_mouvement: dotation.id, motif: raison, id_user }, t);
    return verrou;
  });
}

// Exceptions accordées à un membre (Étape 4 F5), les plus récentes d'abord :
// [{ mouvement, auteur, annulee: { motif, par, date } | null }]
async function exceptionsDuMembre(idMembre, { limite = 10 } = {}) {
  const idsCartes = (await Carte.findAll({ where: { id_membre: Number(idMembre) || 0, type: 'famille' }, attributes: ['id'] })).map(c => c.id);
  if (!idsCartes.length) return [];
  const lignes = await CarteMouvement.findAll({
    where: { id_carte: idsCartes, type: 'exception' },
    include: [{ model: db.User, as: 'auteur', attributes: ['nom', 'login'] }],
    order: [['date_operation', 'DESC'], ['id', 'DESC']],
    limit: limite,
  });
  const annulations = lignes.length ? await CarteMouvement.findAll({
    where: { id_mouvement_annule: lignes.map(l => l.id) },
    include: [{ model: db.User, as: 'auteur', attributes: ['nom', 'login'] }],
  }) : [];
  const parId = Object.fromEntries(annulations.map(a => [a.id_mouvement_annule, a]));
  const nom = u => (u ? u.nom || u.login : null);
  return lignes.map(l => ({
    mouvement: l,
    auteur: nom(l.auteur),
    annulee: parId[l.id] ? { motif: parId[l.id].motif, par: nom(parId[l.id].auteur), date: parId[l.id].date_operation } : null,
  }));
}

// Annuler une exception (admin) : ligne inverse ; acceptée même si la quantité a déjà été utilisée
async function annulerException({ id_mouvement, motif, id_user }) {
  const m = await CarteMouvement.findByPk(Number(id_mouvement) || 0);
  if (!m || m.type !== 'exception') throw new ErreurOperation('Exception introuvable.');
  return comptes.annulerMouvement({ id_mouvement: m.id, motif, id_user });
}

// Membre d'une exception (pour revenir sur sa carte ou sa fiche)
async function membreDeLException(idMouvement) {
  const m = await CarteMouvement.findByPk(Number(idMouvement) || 0);
  const carte = m ? await Carte.findByPk(m.id_carte) : null;
  return carte ? { carte, idMembre: carte.id_membre } : null;
}

// ── Carte client : chargement (Étape 4 F7, décisions du 2026-11-27) ─────────────────
// Une vente « carte » (payée en totalité, au nom du client) + son paiement (caisse de celui qui encaisse)
// + une ligne « chargement » reliée à la vente : le solde augmente de N sachets, prix figé. Pas de bon, pas de
// sortie de stock (les sachets sortent au retrait). Refusé sur la carte du client « Anonyme ».
// Bonus clients F2 (2026-12-17, services/bonus.js) : à partir de 50 sachets, bonus obligatoire (0 accepté) ;
// la vente garde quantité + bonus, le client paie la quantité, la carte reçoit quantité + bonus.
const { aujourdhui } = require('./rapport/periode');
const { ID_CLIENT_ANONYME } = require('../config/constantes');
const caisse = require('./caisse');
const { lireBonus } = require('./bonus');

function lirePrix(prix) {
  const s = String(prix ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const p = Math.round(Number(s) * 100) / 100;
  if (s === '' || !Number.isFinite(p) || p <= 0) throw new ErreurOperation('Saisissez le prix du sachet (plus de 0 F).');
  return p;
}

async function chargerAvecVente({ id_carte, quantite, bonus, prix_unitaire, user }) {
  const prix = lirePrix(prix_unitaire);
  const q = Number(quantite);
  if (!Number.isInteger(q) || q < 1) throw new ErreurOperation('La quantité doit être un nombre entier de sachets (au moins 1).');
  return sequelize.transaction(async t => {
    const carte = await Carte.findByPk(Number(id_carte) || 0, { transaction: t });
    if (!carte || carte.type !== 'client') throw new ErreurOperation('Carte client introuvable.');
    if (carte.id_client === ID_CLIENT_ANONYME) {
      throw new ErreurOperation('La carte du client « Anonyme » ne peut pas être chargée : créez d’abord la fiche du client et imprimez sa carte.');
    }
    const lu = lireBonus({ quantite: q, bonus, id_client: carte.id_client });
    if (lu.erreur) throw new ErreurOperation(lu.erreur);
    const b = lu.bonus;
    const montant = Math.round(q * prix * 100) / 100;
    const date = aujourdhui();
    const cloture = await caisse.verifierJourneeNonCloturee({ user, date, montant, transaction: t });
    if (cloture) throw new ErreurOperation(cloture);
    const ancienSolde = carte.solde_sachets;
    const vente = await db.Vente.create({
      type_vente: 'carte', quantite: q, bonus: b, bonus_origine: 'carte', prix_unitaire: prix, montant, type_paiement: 'total', date_vente: date,
      id_client: carte.id_client, user: user.id, observation: `Chargement de la carte ${carte.numero}`,
    }, { transaction: t });
    await db.Paiement.create({ montant, date, id_vente: vente.id, id_user: user.id }, { transaction: t });
    const mouvement = await comptes.chargerCarte({ id_carte: carte.id, quantite: q + b, id_vente: vente.id, id_user: user.id }, t);
    return { vente, mouvement, ancienSolde, nouveauSolde: ancienSolde + q + b };
  });
}

// Prix du dernier chargement du client (pour préremplir), null s'il n'en a pas
async function dernierPrixChargement(idClient) {
  const v = await db.Vente.findOne({ where: { id_client: idClient, type_vente: 'carte' }, order: [['id', 'DESC']], attributes: ['prix_unitaire'] });
  return v ? v.prix_unitaire : null;
}

// Reçu d'un chargement : { mouvement, vente, carte, client, ancienSolde, nouveauSolde, auteur }
async function recuChargement(idMouvement) {
  const mouvement = await CarteMouvement.findByPk(Number(idMouvement) || 0, {
    include: [{ model: db.User, as: 'auteur', attributes: ['nom', 'login'] }],
  });
  if (!mouvement || mouvement.type !== 'chargement') throw new ErreurOperation('Chargement introuvable.');
  const carte = await Carte.findByPk(mouvement.id_carte);
  const vente = mouvement.id_vente ? await db.Vente.findByPk(mouvement.id_vente) : null;
  const client = carte ? await db.Client.findByPk(carte.id_client) : null;
  // Solde juste après ce chargement (somme des effets jusqu'à cette ligne)
  const nouveauSolde = Number(await CarteMouvement.sum('effet_solde', { where: { id_carte: mouvement.id_carte, id: { [Op.lte]: mouvement.id } } })) || 0;
  const annulation = await CarteMouvement.findOne({ where: { id_mouvement_annule: mouvement.id } });
  return {
    mouvement, vente, carte, client, annulation,
    nouveauSolde, ancienSolde: nouveauSolde - mouvement.effet_solde,
    auteur: mouvement.auteur ? mouvement.auteur.nom || mouvement.auteur.login : null,
  };
}

// ── Carte client : retrait (Étape 4 F8, décisions du 2026-11-27) ─────────────────────
// Débit de la carte DÈS le bon (ligne « retrait ») + bon d'enlèvement (origine « carte_prepaye », au nom du client),
// dans la même transaction. Pas de vente (l'argent est entré au chargement). Le stock bouge seulement quand l'usine
// scanne le bon ; remise partielle : le reste du bon reste valable. Annulation (admin, gestionnaire) tant que l'usine
// n'a rien remis : bon annulé + retrait annulé (les sachets reviennent sur la carte). Pas de PIN ni de limite.
const nomClient = c => (c ? [c.nom, c.prenom].filter(Boolean).join(' ') : '-');

async function retirerAvecBon({ id_carte, quantite, id_user }) {
  verifierBonsActifs();
  return sequelize.transaction(async t => {
    const carte = await Carte.findByPk(Number(id_carte) || 0, { transaction: t });
    if (!carte || carte.type !== 'client') throw new ErreurOperation('Carte client introuvable.');
    const client = await db.Client.findByPk(carte.id_client, { transaction: t });
    const bon = await stockEau.creerBon({
      origine_type: 'carte_prepaye',
      origine_id: carte.id_client,
      id_client: carte.id_client,
      id_carte: carte.id,
      beneficiaire: `Carte — ${nomClient(client)}`,
      quantite,
      id_user,
    }, t);
    const mouvement = await comptes.retirerCarte({ id_carte: carte.id, quantite, id_bon: bon.id, id_user }, t);
    return { bon, mouvement };
  });
}

// Bon de retrait et son récapitulatif : ancien solde → retiré → reste (au moment du bon), dernier chargement
async function bonCarteClient(idBon, transaction) {
  const bon = await BonEnlevement.findByPk(Number(idBon) || 0, { transaction });
  if (!bon || bon.origine_type !== 'carte_prepaye') throw new ErreurOperation('Bon de carte client introuvable.');
  const carte = await Carte.findByPk(bon.id_carte, { transaction });
  const client = await db.Client.findByPk(bon.id_client, { transaction });
  const retrait = await CarteMouvement.findOne({
    where: { id_bon: bon.id, type: 'retrait' },
    include: [{ model: db.User, as: 'auteur', attributes: ['nom', 'login'] }],
    transaction,
  });
  let soldeApres = null;
  let dernierChargement = null;
  if (retrait) {
    soldeApres = Number(await CarteMouvement.sum('effet_solde', { where: { id_carte: retrait.id_carte, id: { [Op.lte]: retrait.id } }, transaction })) || 0;
    dernierChargement = await CarteMouvement.findOne({
      where: { id_carte: retrait.id_carte, type: 'chargement', id: { [Op.lt]: retrait.id } },
      order: [['id', 'DESC']],
      transaction,
    });
  }
  return {
    bon, carte, client, retrait, nom: nomClient(client),
    soldeAvant: retrait ? soldeApres + retrait.quantite : null,
    soldeApres,
    dernierChargement,
    auteur: retrait && retrait.auteur ? retrait.auteur.nom || retrait.auteur.login : null,
  };
}

async function annulerBonCarteClient({ id_bon, motif, id_user }) {
  const raison = String(motif || '').trim();
  if (!raison) throw new ErreurOperation('Indiquez le motif de l’annulation.');
  return sequelize.transaction(async t => {
    const { bon, retrait } = await bonCarteClient(id_bon, t);
    const verrou = await BonEnlevement.findByPk(bon.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (verrou.statut === 'annule') throw new ErreurOperation('Ce bon est déjà annulé.');
    if (verrou.quantite_enlevee > 0 || verrou.statut !== 'ouvert') {
      throw new ErreurOperation('L’usine a déjà remis des sachets sur ce bon : il ne peut plus être annulé.');
    }
    await stockEau.annulerBon(bon.id, t);
    if (retrait) await comptes.annulerMouvement({ id_mouvement: retrait.id, motif: raison, id_user }, t);
    return verrou;
  });
}

// ── Carte client : annuler un chargement (Étape 4 F9, admin) ─────────────────────────
// Ligne « annulation » (débit des sachets du chargement) + la vente « carte » annulée comme une vente normale
// (copiée dans ventes_annuler, paiement retiré, vente supprimée) : le caissier rend l'argent.
// Refusé si le chargement a déjà servi en partie (solde insuffisant), si la carte a été remplacée, ou déjà annulé.
async function annulerChargement({ id_mouvement, motif, id_user }) {
  const raison = String(motif || '').trim().slice(0, 255);
  if (!raison) throw new ErreurOperation('Indiquez le motif de l’annulation.');
  return sequelize.transaction(async t => {
    const m = await CarteMouvement.findByPk(Number(id_mouvement) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!m || m.type !== 'chargement') throw new ErreurOperation('Chargement introuvable.');
    const carte = await Carte.findByPk(m.id_carte, { transaction: t });
    if (!carte.actif) throw new ErreurOperation('Cette carte a été remplacée : son chargement ne peut plus être annulé (le solde est passé sur la nouvelle carte).');
    const annulation = await comptes.annulerMouvement({ id_mouvement: m.id, motif: raison, id_user }, t);
    const vente = m.id_vente ? await db.Vente.findByPk(m.id_vente, { transaction: t, lock: t.LOCK.UPDATE }) : null;
    if (vente) {
      await sequelize.query(
        `INSERT INTO ventes_annuler
           (id, type_vente, quantite, bonus, observation, type_paiement, montant, prix_unitaire, date_vente, id_client, user, livreur, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        {
          replacements: [vente.id, vente.type_vente, vente.quantite, vente.bonus || 0, `Chargement de carte annulé : ${raison}`, vente.type_paiement,
            vente.montant, vente.prix_unitaire, vente.date_vente, vente.id_client, id_user, null],
          transaction: t,
        },
      );
      await db.Paiement.destroy({ where: { id_vente: vente.id }, transaction: t });
      await vente.destroy({ transaction: t });
    }
    return { annulation, vente, carte };
  });
}

// Derniers bons de retrait d'une carte (fiche de la caisse)
async function derniersBonsClient(idCarte, limite = 5) {
  const retraits = await CarteMouvement.findAll({
    where: { id_carte: idCarte, type: 'retrait' }, order: [['date_operation', 'DESC'], ['id', 'DESC']], limit: limite,
  });
  const bons = retraits.length ? await BonEnlevement.findAll({ where: { id: retraits.map(r => r.id_bon).filter(Boolean) } }) : [];
  const parId = Object.fromEntries(bons.map(b => [b.id, b]));
  return retraits.map(r => ({ retrait: r, bon: parId[r.id_bon] || null })).filter(x => x.bon);
}

module.exports = {
  ErreurOperation, MESSAGE_BONS_INACTIFS, nomMembre, doterAvecBon, bonFamille, annulerBonFamille,
  exceptionsDuMembre, annulerException, membreDeLException,
  chargerAvecVente, dernierPrixChargement, recuChargement,
  retirerAvecBon, bonCarteClient, annulerBonCarteClient, derniersBonsClient,
  annulerChargement,
  // Carte d'une ligne du relevé (pour revenir sur sa fiche)
  carteDuMouvement: membreDeLException,
};
