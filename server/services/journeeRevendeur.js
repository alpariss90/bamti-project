// La journée du revendeur (Étape 1 bis, PROMPT_00.md § 5.10) : règles métier.
//
//   1. Demande du matin (revendeur, application ; en secours gestionnaire / usine sur le web) ; une nouvelle
//      demande dans la journée quand tout le chargé est vendu (décision du 2026-12-12)
//   2. Validation (admin, gestionnaire) : quantité + bonus saisi à la main → un bon d'enlèvement du total
//   3. Chargement au magasin (usine) : le bon est retiré EN TOTALITÉ, le stock sort
//   4. Ventes : seulement si chargé, journée ouverte, et dans la limite du chargé (hors bonus)
//   5. Clôture (revendeur, application, avec remise d'argent) — fonctionnalités 4 et 5
//   6. Retour du soir (usine) : ramené + bonus ramené → dette en sachets, anomalie,
//      sachets remis en stock, bon « clôturé »
//
// Avant la bascule (config/stock.js, bonsActifs: false) : aucun bon, le stock ne bouge pas ; tout le reste fonctionne.
// Les droits (qui fait quoi) sont vérifiés par les écrans ; ce service reçoit l'utilisateur qui agit.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const { aujourdhui } = require('./rapport/periode');
const STOCK = require('../config/stock');
const caisse = require('./caisse');
const { validerVentesRevendeur } = require('./validationRevendeur');

const { sequelize, User, VenteTmp, PaiementTmp, JourneeRevendeur, ChargementRevendeur, RetourRevendeur, BonEnlevement, CaisseJournee, Commande } = db;

// Erreur à afficher telle quelle (web ou application)
class ErreurJournee extends Error {}

const fmt = n => new Intl.NumberFormat('fr-FR').format(n);
const entierPositif = v => String(v ?? '').trim() !== '' && Number.isInteger(Number(v)) && Number(v) > 0;
const entierPositifOuNul = v => String(v ?? '').trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0;
const nomComplet = u => [u.nom, u.prenom].filter(Boolean).join(' ');

function avecTransaction(transaction, travail) {
  return transaction ? travail(transaction) : sequelize.transaction(t => travail(t));
}

async function chargerRevendeur(idUser, t) {
  const u = await User.findByPk(Number(idUser) || 0, { transaction: t });
  if (!u || u.profil !== 'revendeur' || !u.isActive) throw new ErreurJournee('Revendeur introuvable ou désactivé.');
  return u;
}

// Journée d'un revendeur pour une date (créée si besoin), verrouillée
async function journeeDe(idUser, date, t, { creer = false } = {}) {
  const where = { id_user: idUser, date_journee: date };
  let journee = await JourneeRevendeur.findOne({ where, transaction: t, lock: t.LOCK.UPDATE });
  if (!journee && creer) {
    journee = await JourneeRevendeur.create(where, { transaction: t });
  }
  return journee;
}

async function chargementVerrouille(idChargement, t) {
  const c = await ChargementRevendeur.findByPk(Number(idChargement) || 0, {
    include: [{ model: JourneeRevendeur, as: 'journee' }],
    transaction: t,
    lock: t.LOCK.UPDATE
  });
  if (!c) throw new ErreurJournee('Demande de chargement introuvable.');
  return c;
}

const dateFR = d => String(d).slice(0, 10).split('-').reverse().join('/');

// Journée d'un jour précédent, chargée mais jamais clôturée (oubli) : à clôturer avant toute nouvelle demande
async function journeeAnterieureNonCloturee(idRevendeur, transaction) {
  return JourneeRevendeur.findOne({
    where: { id_user: idRevendeur, statut: 'ouverte', date_journee: { [Op.lt]: aujourdhui() } },
    include: [{ model: ChargementRevendeur, as: 'chargements', where: { statut: 'chargee' }, attributes: ['id'] }],
    order: [['date_journee', 'ASC']],
    transaction
  });
}

function verifierJourneeOuverte(journee) {
  if (journee && journee.statut !== 'ouverte') {
    throw new ErreurJournee('La journée de ce revendeur est clôturée : plus rien n’est possible pour aujourd’hui.');
  }
}

// =======================
// Demande
// =======================

// Une nouvelle demande est-elle possible ? (décisions du 2026-12-12 : plusieurs chargements par jour)
//   - pas de demande en cours (en attente de validation, ou validée mais pas encore chargée) ;
//   - s'il a déjà été chargé : RESTE À VENDRE = 0 (chargé − vendu − réservé pour ses commandes) ;
//   - pas de limite au nombre de demandes ; journée clôturée ou journée précédente oubliée : vérifiés à part.
// e = etat(...) de la journée ; renvoie le motif du refus, ou null si la demande est possible.
function motifRefusDemande(e) {
  const enCours = e.chargements.find(c => c.statut === 'demandee' || c.statut === 'validee');
  if (enCours) {
    return enCours.statut === 'demandee'
      ? 'Vous avez déjà une demande en attente de validation : modifiez-la ou annulez-la.'
      : 'Votre demande est déjà validée : faites d’abord charger le bon à l’usine.';
  }
  if (e.estCharge && e.resteAVendre > 0) {
    return `Il vous reste ${fmt(e.resteAVendre)} sachet(s) à vendre : vous pourrez demander de nouveaux sachets quand tout sera vendu.`;
  }
  return null;
}

// Demande de sachets, pour le jour même (date de Niamey) : la première du matin, puis une nouvelle chaque fois que
// tout le chargé est vendu (motifRefusDemande). uuid (téléphone) : une demande renvoyée après une coupure n'est pas
// créée deux fois.
async function demander({ id_revendeur, quantite, uuid, source = 'mobile', id_user }, transaction) {
  if (!entierPositif(quantite)) throw new ErreurJournee('La quantité demandée doit être un nombre entier positif.');
  return avecTransaction(transaction, async t => {
    if (uuid) {
      const deja = await ChargementRevendeur.findOne({ where: { uuid }, transaction: t });
      if (deja) return { chargement: deja, dejaEnregistre: true };
    }
    await chargerRevendeur(id_revendeur, t);
    const oubliee = await journeeAnterieureNonCloturee(id_revendeur, t);
    if (oubliee) {
      throw new ErreurJournee(`Clôturez d’abord votre journée du ${dateFR(oubliee.date_journee)} avant de faire une nouvelle demande.`);
    }
    const journee = await journeeDe(id_revendeur, aujourdhui(), t, { creer: true });
    verifierJourneeOuverte(journee);

    const refus = motifRefusDemande(await etat(id_revendeur, journee.date_journee, t));
    if (refus) throw new ErreurJournee(refus);

    const chargement = await ChargementRevendeur.create({
      uuid: uuid || null,
      id_journee: journee.id,
      quantite_demandee: Number(quantite),
      source_demande: source === 'web' ? 'web' : 'mobile',
      id_user_demande: id_user || id_revendeur
    }, { transaction: t });
    return { chargement, dejaEnregistre: false };
  });
}

// Le revendeur change ou annule sa propre demande, tant qu'elle n'est pas validée
async function modifierDemande({ id_chargement, id_revendeur, quantite }, transaction) {
  if (!entierPositif(quantite)) throw new ErreurJournee('La quantité demandée doit être un nombre entier positif.');
  return avecTransaction(transaction, async t => {
    const c = await chargementVerrouille(id_chargement, t);
    if (c.journee.id_user !== Number(id_revendeur)) throw new ErreurJournee('Demande de chargement introuvable.');
    if (c.statut !== 'demandee') throw new ErreurJournee('Cette demande a déjà été validée : demandez au gestionnaire de la modifier.');
    verifierJourneeOuverte(c.journee);
    await c.update({ quantite_demandee: Number(quantite) }, { transaction: t });
    return c;
  });
}

async function annulerDemande({ id_chargement, id_revendeur }, transaction) {
  return avecTransaction(transaction, async t => {
    const c = await chargementVerrouille(id_chargement, t);
    if (c.journee.id_user !== Number(id_revendeur)) throw new ErreurJournee('Demande de chargement introuvable.');
    if (c.statut !== 'demandee') throw new ErreurJournee('Cette demande a déjà été validée : demandez au gestionnaire de l’annuler.');
    await c.update({ statut: 'annulee', id_user_annulation: Number(id_revendeur), motif_annulation: 'Annulée par le revendeur' }, { transaction: t });
    return c;
  });
}

// =======================
// Validation, modification, annulation (admin, gestionnaire)
// =======================

// Validation : quantité (sans bonus) + bonus saisi à la main → bon d'enlèvement du total (après la bascule)
async function valider({ id_chargement, quantite, bonus = 0, id_user }, transaction) {
  if (!entierPositif(quantite)) throw new ErreurJournee('La quantité à charger doit être un nombre entier positif.');
  if (!entierPositifOuNul(bonus)) throw new ErreurJournee('Le bonus doit être un nombre entier positif ou nul.');
  return avecTransaction(transaction, async t => {
    const c = await chargementVerrouille(id_chargement, t);
    if (c.statut !== 'demandee') throw new ErreurJournee('Cette demande n’est plus en attente de validation.');
    verifierJourneeOuverte(c.journee);

    let idBon = null;
    if (STOCK.bonsActifs) {
      const revendeur = await chargerRevendeur(c.journee.id_user, t);
      const bon = await stockEau.creerBon({
        origine_type: 'revendeur',
        origine_id: c.id,
        beneficiaire: `${nomComplet(revendeur)} (revendeur)`,
        quantite: Number(quantite) + Number(bonus),
        date: c.journee.date_journee,
        id_user
      }, t);
      idBon = bon.id;
    }
    await c.update({
      quantite: Number(quantite),
      bonus: Number(bonus),
      statut: 'validee',
      id_bon: idBon,
      id_user_validation: id_user,
      date_validation: new Date()
    }, { transaction: t });
    return c;
  });
}

// Correction avant chargement (ex. l’usine n'a que 938 sachets : 900 + 38). Le bon suit.
async function modifier({ id_chargement, quantite, bonus = 0, id_user }, transaction) {
  if (!entierPositif(quantite)) throw new ErreurJournee('La quantité à charger doit être un nombre entier positif.');
  if (!entierPositifOuNul(bonus)) throw new ErreurJournee('Le bonus doit être un nombre entier positif ou nul.');
  return avecTransaction(transaction, async t => {
    const c = await chargementVerrouille(id_chargement, t);
    if (c.statut !== 'validee') {
      throw new ErreurJournee(c.statut === 'chargee'
        ? 'Ce chargement est déjà fait : il ne peut plus être modifié.'
        : 'Seule une demande validée et pas encore chargée peut être modifiée.');
    }
    verifierJourneeOuverte(c.journee);
    if (c.id_bon) await stockEau.modifierQuantiteBon(c.id_bon, Number(quantite) + Number(bonus), t);
    await c.update({ quantite: Number(quantite), bonus: Number(bonus), id_user_validation: id_user, date_validation: new Date() }, { transaction: t });
    return c;
  });
}

// Annulation tant que ce n'est pas chargé (revendeur absent, erreur) : son bon est annulé
async function annuler({ id_chargement, id_user, motif }, transaction) {
  return avecTransaction(transaction, async t => {
    const c = await chargementVerrouille(id_chargement, t);
    if (!['demandee', 'validee'].includes(c.statut)) {
      throw new ErreurJournee(c.statut === 'chargee' ? 'Ce chargement est déjà fait : il ne peut plus être annulé.' : 'Cette demande est déjà annulée.');
    }
    if (c.id_bon) await stockEau.annulerBon(c.id_bon, t);
    await c.update({
      statut: 'annulee',
      id_user_annulation: id_user,
      motif_annulation: String(motif || '').trim().slice(0, 255) || null
    }, { transaction: t });
    return c;
  });
}

// =======================
// Chargement (usine)
// =======================

// Le bon est retiré en totalité (l’usine ne modifie pas la quantité). Désigné par le chargement ou le code du bon.
async function charger({ id_chargement, code, id_user }, transaction) {
  return avecTransaction(transaction, async t => {
    let idChargement = id_chargement;
    if (!idChargement && code) {
      const bon = await stockEau.trouverBon(code, t);
      if (!bon || bon.origine_type !== 'revendeur') throw new ErreurJournee('Bon de revendeur introuvable. Vérifiez le numéro.');
      idChargement = bon.origine_id;
    }
    const c = await chargementVerrouille(idChargement, t);
    if (c.statut === 'chargee') throw new ErreurJournee('Ce chargement a déjà été fait.');
    if (c.statut !== 'validee') throw new ErreurJournee('Cette demande n’a pas encore été validée par le gestionnaire ou l’admin.');
    verifierJourneeOuverte(c.journee);

    if (c.id_bon) {
      await stockEau.enlever({ id_bon: c.id_bon, quantite: c.quantite + c.bonus, id_user, chargementRevendeur: true }, t);
    }
    await c.update({ statut: 'chargee', id_user_chargement: id_user, date_chargement: new Date() }, { transaction: t });
    return c;
  });
}

// =======================
// État de la journée et ventes
// =======================

// Ventes du jour reçues du téléphone (sachets de l'entreprise, jamais le bonus)
async function vendu(idRevendeur, date, transaction) {
  return (await VenteTmp.sum('quantite', { where: { user: idRevendeur, date_vente: date }, transaction })) || 0;
}

// Sachets réservés par les commandes prises en charge et pas encore livrées (commandes livrées par les revendeurs, F1).
// saufCommande : la commande en cours de livraison (sa propre réservation ne la bloque pas)
async function reserveCommandes(idRevendeur, transaction, { saufCommande } = {}) {
  const where = { id_revendeur_prise: idRevendeur, statut: 'en attente' };
  if (saufCommande) where.id = { [Op.ne]: Number(saufCommande) };
  return (await Commande.sum('quantite_prise', { where, transaction })) || 0;
}

// Chiffres d'une journée : chargé (hors bonus), bonus, vendu, réservé (commandes prises), reste à vendre
async function etat(idRevendeur, date = aujourdhui(), transaction, { saufCommande } = {}) {
  const journee = await JourneeRevendeur.findOne({
    where: { id_user: idRevendeur, date_journee: date },
    include: [{ model: ChargementRevendeur, as: 'chargements' }, { model: RetourRevendeur, as: 'retour' }],
    transaction
  });
  const chargements = journee ? journee.chargements.filter(c => c.statut !== 'annulee') : [];
  const charges = chargements.filter(c => c.statut === 'chargee');
  const charge = charges.reduce((s, c) => s + c.quantite, 0);
  const bonus = charges.reduce((s, c) => s + c.bonus, 0);
  const ventes = await vendu(idRevendeur, date, transaction);
  const reserve = await reserveCommandes(idRevendeur, transaction, { saufCommande });
  return {
    journee,
    chargements,
    estCharge: charges.length > 0,
    charge,
    bonus,
    vendu: ventes,
    reserve,
    resteAVendre: Math.max(charge - ventes - reserve, 0),
    ouverte: !journee || journee.statut === 'ouverte'
  };
}

// Une vente du revendeur est-elle permise ? (appelée à la réception des ventes du téléphone)
// Refusée si la journée n'est pas chargée, si elle est clôturée, ou au-delà du reste à vendre.
// saufCommande : livraison d'une commande prise en charge (sa propre réservation compte comme disponible)
async function verifierVente({ id_revendeur, date, quantite, saufCommande }, transaction) {
  const e = await etat(id_revendeur, date, transaction, { saufCommande });
  if (!e.ouverte) throw new ErreurJournee('Journée clôturée : plus aucune vente n’est acceptée pour ce jour.');
  if (!e.estCharge) throw new ErreurJournee('Chargement pas encore validé au magasin : aucune vente possible.');
  if (Number(quantite) > e.resteAVendre) {
    throw new ErreurJournee(`Vente refusée : il ne reste que ${fmt(e.resteAVendre)} sachet(s) à vendre sur le chargement.`);
  }
  return e;
}

// =======================
// Retour du soir (usine)
// =======================

// Seulement après la clôture. ramene / bonus_ramene saisis à la main ; bonus : « correct » ou manque saisi.
// Manque (chargé − vendu − ramené) + manque de bonus = dette en sachets. Surplus = anomalie (pas de crédit).
// Les sachets ramenés rentrent en stock sur le(s) bon(s), puis les bons passent à « clôturé ».
async function enregistrerRetour({ id_journee, ramene, bonus_ramene, bonus_correct, manque_bonus, commentaire, id_user }, transaction) {
  if (!entierPositifOuNul(ramene)) throw new ErreurJournee('Le nombre de sachets ramenés doit être un nombre entier positif ou nul.');
  if (!entierPositifOuNul(bonus_ramene)) throw new ErreurJournee('Le bonus ramené doit être un nombre entier positif ou nul.');
  const bonusOk = bonus_correct === true || bonus_correct === 'true' || bonus_correct === '1' || bonus_correct === 1;
  if (!bonusOk && !entierPositif(manque_bonus)) {
    throw new ErreurJournee('Indiquez « Bonus correct », ou le nombre de sachets qui manquent sur le bonus.');
  }

  return avecTransaction(transaction, async t => {
    const journee = await JourneeRevendeur.findByPk(Number(id_journee) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!journee) throw new ErreurJournee('Journée introuvable.');
    if (journee.statut === 'ouverte') throw new ErreurJournee('Le revendeur n’a pas encore clôturé sa journée : le retour n’est pas encore possible.');
    if (journee.statut === 'controlee') throw new ErreurJournee('Le retour de cette journée a déjà été enregistré.');

    const e = await etat(journee.id_user, journee.date_journee, t);
    const qRamene = Number(ramene);
    const qBonusRamene = Number(bonus_ramene);
    const attendu = Math.max(e.charge - e.vendu, 0);
    const manqueSachets = Math.max(attendu - qRamene, 0);
    const surplus = Math.max(qRamene - attendu, 0) + Math.max(qBonusRamene - e.bonus, 0);
    const manqueBonus = bonusOk ? 0 : Number(manque_bonus);

    // Stock réel : les sachets ramenés rentrent sur les bons du jour, puis les bons sont clôturés
    const bons = e.chargements.filter(c => c.statut === 'chargee' && c.id_bon).map(c => c.id_bon);
    if (bons.length) {
      let aRemettre = qRamene + qBonusRamene;
      for (let i = 0; i < bons.length; i++) {
        const bon = await BonEnlevement.findByPk(bons[i], { transaction: t });
        const dernier = i === bons.length - 1;
        // Le dernier bon reçoit le reste ; au-delà de ce qui a été retiré : accepté mais marqué en anomalie
        const q = dernier ? aRemettre : Math.min(aRemettre, bon.quantite_enlevee);
        if (q > 0) {
          await stockEau.retourner({
            id_bon: bon.id, quantite: q, id_user, accepterDepassement: true, retourRevendeur: true,
            motif: `Retour du soir du revendeur (journée du ${String(journee.date_journee).split('-').reverse().join('/')})`
          }, t);
          aRemettre -= q;
        }
        await stockEau.cloturerBon(bon.id, t);
      }
    }

    const retour = await RetourRevendeur.create({
      id_journee: journee.id,
      charge: e.charge,
      bonus_charge: e.bonus,
      vendu: e.vendu,
      ramene: qRamene,
      bonus_ramene: qBonusRamene,
      bonus_correct: bonusOk,
      manque_bonus: manqueBonus,
      manque_sachets: manqueSachets,
      surplus,
      dette: manqueSachets + manqueBonus,
      anomalie: surplus > 0,
      commentaire: String(commentaire || '').trim().slice(0, 500) || null,
      id_user
    }, { transaction: t });

    await journee.update({ statut: 'controlee' }, { transaction: t });
    return retour;
  });
}

// =======================
// Clôture (revendeur depuis l'application ; gestionnaire en secours, fonctionnalité 8)
// =======================

// Argent encaissé un jour (versements reçus du téléphone, validés ou non)
async function encaisseDuJour(idRevendeur, date, transaction) {
  const [ligne] = await sequelize.query(
    `SELECT COALESCE(SUM(p.montant), 0) AS total
       FROM paiements_tmp p
       JOIN ventes_tmp v ON v.id = p.id_vente
      WHERE v.user = :idRevendeur AND p.date = :date`,
    { replacements: { idRevendeur, date }, type: sequelize.QueryTypes.SELECT, transaction }
  );
  return Math.round((Number(ligne && ligne.total) || 0) * 100) / 100;
}

// En une seule opération (tout ou rien) :
//   1. journée ouverte ; demande pas encore validée → annulée ; validée mais pas chargée → refus ;
//   2. ventes et versements du jour validés automatiquement (tables officielles, à son nom) ;
//   3. argent encaissé > 0 → clôture de caisse + remise vers le destinataire (circuit du caissier) ;
//      encaissé = 0 → pas de remise (« rien à remettre ») ;
//   4. journée « cloturee », avec qui a clôturé (revendeur ou gestionnaire = secours), quand, commentaire.
async function cloturer({ id_revendeur, date = aujourdhui(), id_destinataire, montant, commentaire, par = 'revendeur', id_user, commentaire_cloture }, transaction) {
  return avecTransaction(transaction, async t => {
    const revendeur = await chargerRevendeur(id_revendeur, t);
    if (String(date) > aujourdhui()) throw new ErreurJournee('Impossible de clôturer une journée future.');
    // Un jour sans chargement (ex. il n'a fait qu'encaisser d'anciennes dettes) se clôture aussi
    const journee = await journeeDe(revendeur.id, date, t, { creer: true });
    if (journee.statut !== 'ouverte') throw new ErreurJournee(`La journée du ${dateFR(date)} est déjà clôturée.`);

    const chargements = await ChargementRevendeur.findAll({ where: { id_journee: journee.id }, transaction: t, lock: t.LOCK.UPDATE });
    // Clôture de secours (gestionnaire / admin, aucun téléphone) : motif obligatoire, seulement une journée chargée
    if (par === 'gestionnaire') {
      if (!String(commentaire_cloture || '').trim()) {
        throw new ErreurJournee('Indiquez pourquoi vous clôturez à la place du revendeur (téléphone volé, cassé…).');
      }
      if (!chargements.some(c => c.statut === 'chargee')) {
        throw new ErreurJournee('Cette journée n’a pas de chargement fait : annulez plutôt la demande (rien n’est sorti).');
      }
    }
    if (chargements.some(c => c.statut === 'validee')) {
      throw new ErreurJournee('Un chargement a été validé mais pas encore fait au magasin : voyez le gestionnaire (il doit le faire charger ou l’annuler) avant de clôturer.');
    }
    for (const c of chargements.filter(c => c.statut === 'demandee')) {
      await c.update({ statut: 'annulee', id_user_annulation: id_user || revendeur.id, motif_annulation: 'Annulée à la clôture (jamais validée)' }, { transaction: t });
    }

    // Commandes prises en charge et pas livrées : libérées (elles pourront partir dans une tournée)
    const commandesLiberees = await require('./commandesRevendeur').libererALaCloture({ id_revendeur: revendeur.id, id_user: id_user || revendeur.id }, t);

    // Validation automatique des ventes et versements du jour
    await validerVentesRevendeur({ id_user: revendeur.id, date, transaction: t });

    // Argent : circuit de caisse (F4), seulement s'il y a quelque chose à remettre
    const encaisse = await caisse.montantEncaisse(revendeur.id, date, t);
    let remise = null;
    let idCaisseJournee = null;
    if (encaisse > 0) {
      try {
        ({ remise } = await caisse.cloturer({ user: revendeur, date, idDestinataire: id_destinataire, montant, commentaire, transaction: t }));
      } catch (err) {
        if (err instanceof caisse.ErreurCaisse) throw new ErreurJournee(err.message);
        throw err;
      }
      idCaisseJournee = (await CaisseJournee.findOne({ where: { id_user: revendeur.id, date }, transaction: t })).id;
    }

    await journee.update({
      statut: 'cloturee',
      cloture_par: par === 'gestionnaire' ? 'gestionnaire' : 'revendeur',
      id_user_cloture: id_user || revendeur.id,
      date_cloture: new Date(),
      commentaire_cloture: String(commentaire_cloture || '').trim().slice(0, 500) || null,
      id_caisse_journee: idCaisseJournee
    }, { transaction: t });

    return { journee, encaisse, remise, commandesLiberees };
  });
}

module.exports = {
  motifRefusDemande,
  reserveCommandes,
  ErreurJournee,
  journeeAnterieureNonCloturee,
  encaisseDuJour,
  cloturer,
  demander,
  modifierDemande,
  annulerDemande,
  valider,
  modifier,
  annuler,
  charger,
  vendu,
  etat,
  verifierVente,
  enregistrerRetour
};
