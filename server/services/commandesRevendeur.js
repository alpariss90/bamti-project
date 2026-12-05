// Commandes livrées par les revendeurs — fonctionnalité 1 : la prise en charge (décisions du 2026-12-03).
// Le revendeur livre la commande AVEC SES PROPRES SACHETS (chargés le matin) : pas de scan à l'usine pour la commande.
//   - Commandes disponibles : « en attente », du jour ou en retard, avec un bon intact (rien n'est parti), sur aucune
//     feuille de tournée non rentrée, prises par personne.
//   - Prendre en charge (Internet, verrou : un seul revendeur gagne) : journée du jour chargée et ouverte, reste à
//     vendre ≥ la quantité EN ENTIER ; la quantité est réservée dans son reste à vendre (journeeRevendeur.etat).
//   - Renoncer (le revendeur) ; libérer (admin, gestionnaire, motif) ; libération automatique à sa clôture.
//   - Une commande prise ne part pas dans une tournée, et ne se modifie / s'annule / se valide pas sur le web.
//   - Chaque événement est gardé dans commande_prises (historique).
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');
const tournees = require('./tournees');
const journee = require('./journeeRevendeur');
const { aujourdhui } = require('./rapport/periode');

const { sequelize, Commande, CommandePrise, BonEnlevement, Client, User } = db;

class ErreurPrise extends Error {}

const fmt = n => new Intl.NumberFormat('fr-FR').format(n);
const nom = u => (u ? [u.nom, u.prenom].filter(Boolean).join(' ') || u.login : 'un autre revendeur');
const jourNiamey = d =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Niamey', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

const avecTransaction = (transaction, travail) =>
  (transaction ? travail(transaction) : sequelize.transaction(t => travail(t)));

async function historique(t, { commande, id_revendeur, action, quantite = null, motif = null, id_user, anomalie = false }) {
  return CommandePrise.create({
    id_commande: commande.id, id_revendeur, action, quantite, motif: motif ? String(motif).slice(0, 255) : null,
    id_user: id_user || null, date_action: new Date(), anomalie,
  }, { transaction: t });
}

// Bon d'une commande (le dernier non annulé)
const bonDe = (idCommande, t, verrou = false) => BonEnlevement.findOne({
  where: { origine_type: 'commande', origine_id: idCommande, statut: { [Op.ne]: 'annule' } },
  order: [['id', 'DESC']],
  transaction: t,
  ...(verrou && t ? { lock: t.LOCK.UPDATE } : {}),
});

// Raison pour laquelle une commande n'est pas disponible (null = disponible) — commande et bon déjà chargés
function raisonIndisponible(commande, bon, tourneeActive) {
  if (commande.statut !== 'en attente') return 'Cette commande n’est plus en attente (livrée ou annulée).';
  if (jourNiamey(commande.date_commande) > aujourdhui()) return 'Cette commande est prévue pour un autre jour.';
  if (!bon) return 'Cette commande n’a pas de bon d’enlèvement : voyez le bureau.';
  if (bon.statut !== 'ouvert' || bon.quantite_enlevee > 0 || stockEau.resteBon(bon) <= 0) {
    return 'Des sachets de cette commande sont déjà partis : elle ne peut pas être prise en charge.';
  }
  if (tourneeActive) return 'Cette commande est déjà sur une feuille de tournée.';
  return null;
}

// Fiche d'une commande pour l'application
function fiche(commande, bon, { client, revendeur } = {}) {
  return {
    id: commande.id,
    id_client: commande.id_client,
    client: client ? [client.nom, client.prenom].filter(Boolean).join(' ') : null,
    telephone: commande.telephone || (client ? client.telephone : null),
    adresse: client ? client.adresse || null : null,
    quantite: commande.id_revendeur_prise ? commande.quantite_prise : stockEau.resteBon(bon),
    prix_unitaire: commande.prix_unitaire,
    montant: (commande.id_revendeur_prise ? commande.quantite_prise : stockEau.resteBon(bon)) * commande.prix_unitaire,
    date_commande: jourNiamey(commande.date_commande),
    en_retard: jourNiamey(commande.date_commande) < aujourdhui(),
    prise_par: commande.id_revendeur_prise || null,
    prise_par_nom: revendeur ? nom(revendeur) : null,
    date_prise: commande.date_prise || null,
  };
}

// Pour l'application : { disponibles, mesCommandes }
async function listePourRevendeur(idRevendeur) {
  const commandes = await Commande.findAll({
    where: {
      statut: 'en attente',
      [Op.or]: [{ id_revendeur_prise: null }, { id_revendeur_prise: idRevendeur }],
    },
    include: [{ model: Client, attributes: ['nom', 'prenom', 'telephone', 'adresse'] }],
    order: [['date_commande', 'ASC'], ['id', 'ASC']],
  });
  const bons = commandes.length ? await BonEnlevement.findAll({
    where: { origine_type: 'commande', origine_id: { [Op.in]: commandes.map(c => c.id) }, statut: { [Op.ne]: 'annule' } },
  }) : [];
  const bonParCommande = Object.fromEntries(bons.map(b => [b.origine_id, b]));
  const occupes = await tournees.tourneesActivesDesBons(bons.map(b => b.id));
  const disponibles = [];
  const mesCommandes = [];
  for (const c of commandes) {
    const bon = bonParCommande[c.id];
    if (c.id_revendeur_prise === idRevendeur) {
      mesCommandes.push(fiche(c, bon, { client: c.Client }));
    } else if (!raisonIndisponible(c, bon, bon && occupes[bon.id])) {
      disponibles.push(fiche(c, bon, { client: c.Client }));
    }
  }
  return { disponibles, mesCommandes };
}

// Prendre en charge : tout ou rien, sous verrou (commande, bon, journée du revendeur)
async function prendre({ id_commande, id_revendeur }, transaction) {
  return avecTransaction(transaction, async t => {
    const revendeur = await User.findByPk(Number(id_revendeur) || 0, { transaction: t });
    if (!revendeur || revendeur.profil !== 'revendeur' || !revendeur.isActive) throw new ErreurPrise('Revendeur introuvable ou désactivé.');
    const commande = await Commande.findByPk(Number(id_commande) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!commande) throw new ErreurPrise('Commande introuvable.');
    if (commande.id_revendeur_prise === revendeur.id && commande.statut === 'en attente') return commande; // déjà à lui
    if (commande.id_revendeur_prise) {
      const autre = await User.findByPk(commande.id_revendeur_prise, { transaction: t });
      throw new ErreurPrise(`Cette commande vient d’être prise par ${nom(autre)}.`);
    }
    const bon = await bonDe(commande.id, t, true);
    const occupes = bon ? await tournees.tourneesActivesDesBons([bon.id], t) : {};
    const raison = raisonIndisponible(commande, bon, bon && occupes[bon.id]);
    if (raison) throw new ErreurPrise(raison);

    // Journée du jour : chargée, ouverte ; verrou sur la journée (deux prises en même temps ne dépassent pas le reste)
    await db.JourneeRevendeur.findOne({ where: { id_user: revendeur.id, date_journee: aujourdhui() }, transaction: t, lock: t.LOCK.UPDATE });
    const e = await journee.etat(revendeur.id, aujourdhui(), t);
    if (!e.ouverte) throw new ErreurPrise('Votre journée est clôturée : vous ne pouvez plus prendre de commande aujourd’hui.');
    if (!e.estCharge) throw new ErreurPrise('Vous n’êtes pas encore chargé aujourd’hui : faites-vous charger à l’usine avant de prendre une commande.');
    const quantite = stockEau.resteBon(bon);
    if (quantite > e.resteAVendre) {
      throw new ErreurPrise(`Il ne vous reste que ${fmt(e.resteAVendre)} sachet(s) à vendre : cette commande demande ${fmt(quantite)} sachets.`);
    }

    await commande.update({ id_revendeur_prise: revendeur.id, date_prise: new Date(), quantite_prise: quantite }, { transaction: t });
    await historique(t, { commande, id_revendeur: revendeur.id, action: 'prise', quantite, id_user: revendeur.id });
    return commande;
  });
}

// Le revendeur rend la commande (tant qu'il ne l'a pas livrée)
async function renoncer({ id_commande, id_revendeur }, transaction) {
  return avecTransaction(transaction, async t => {
    const commande = await Commande.findByPk(Number(id_commande) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!commande || commande.id_revendeur_prise !== Number(id_revendeur)) throw new ErreurPrise('Vous n’avez pas cette commande en charge.');
    if (commande.statut !== 'en attente') throw new ErreurPrise('Cette commande n’est plus en attente : impossible d’y renoncer.');
    const quantite = commande.quantite_prise;
    await commande.update({ id_revendeur_prise: null, date_prise: null, quantite_prise: null }, { transaction: t });
    await historique(t, { commande, id_revendeur: Number(id_revendeur), action: 'renoncee', quantite, id_user: Number(id_revendeur) });
    return commande;
  });
}

// Libérer une prise en charge (admin, gestionnaire, sur le web) : motif obligatoire
async function liberer({ id_commande, motif, id_user }, transaction) {
  const raison = String(motif || '').trim();
  if (!raison) throw new ErreurPrise('Indiquez pourquoi vous libérez cette commande.');
  return avecTransaction(transaction, async t => {
    const commande = await Commande.findByPk(Number(id_commande) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!commande) throw new ErreurPrise('Commande introuvable.');
    if (!commande.id_revendeur_prise) throw new ErreurPrise('Cette commande n’est prise en charge par aucun revendeur.');
    if (commande.statut !== 'en attente') throw new ErreurPrise('Cette commande n’est plus en attente.');
    const idRevendeur = commande.id_revendeur_prise;
    const quantite = commande.quantite_prise;
    await commande.update({ id_revendeur_prise: null, date_prise: null, quantite_prise: null }, { transaction: t });
    await historique(t, { commande, id_revendeur: idRevendeur, action: 'liberee', quantite, motif: raison, id_user });
    return commande;
  });
}

// À la clôture du revendeur : ses commandes prises et pas livrées sont libérées. Renvoie leur nombre.
async function libererALaCloture({ id_revendeur, id_user }, t) {
  const commandes = await Commande.findAll({
    where: { id_revendeur_prise: id_revendeur, statut: 'en attente' }, transaction: t, lock: t.LOCK.UPDATE,
  });
  for (const commande of commandes) {
    const quantite = commande.quantite_prise;
    await commande.update({ id_revendeur_prise: null, date_prise: null, quantite_prise: null }, { transaction: t });
    await historique(t, { commande, id_revendeur, action: 'liberee', quantite, motif: 'Libérée à la clôture du revendeur (pas livrée)', id_user });
  }
  return commandes.length;
}

// ── Fonctionnalité 2 : livraison (vente du revendeur reçue du téléphone, synchronisation) ─────────────────────
// Préparation (avant d'enregistrer la vente) : contrôles et valeurs IMPOSÉES (client, quantité, prix de la commande).
//   - commande prise par CE revendeur, « en attente », bon intact : livraison normale ;
//   - commande libérée entre-temps (prise par personne), toujours en attente, bon intact : acceptée mais « à vérifier »
//     (le revendeur a vraiment livré avec ses sachets) ;
//   - livrée / annulée, sachets partis (tournée ou usine), sur une feuille, ou prise par un autre : refusée.
// Les messages sont ceux qu'affiche l'application (refus d'un élément de la synchronisation).
async function preparerLivraison({ id_commande, id_revendeur }, t) {
  const commande = await Commande.findByPk(Number(id_commande) || 0, { transaction: t, lock: t.LOCK.UPDATE });
  if (!commande) throw new ErreurPrise('commande introuvable : voyez le gestionnaire');
  if (commande.statut !== 'en attente') throw new ErreurPrise('cette commande est déjà livrée ou annulée : voyez le gestionnaire');
  const bon = await bonDe(commande.id, t, true);
  if (!bon || bon.statut !== 'ouvert' || bon.quantite_enlevee > 0) {
    throw new ErreurPrise('des sachets de cette commande sont déjà partis (tournée ou usine) : voyez le gestionnaire');
  }
  const occupes = await tournees.tourneesActivesDesBons([bon.id], t);
  if (occupes[bon.id]) throw new ErreurPrise('cette commande est sur une feuille de tournée : voyez le gestionnaire');
  let anomalie = false;
  if (commande.id_revendeur_prise && commande.id_revendeur_prise !== Number(id_revendeur)) {
    throw new ErreurPrise('cette commande est prise par un autre revendeur : voyez le gestionnaire');
  }
  if (!commande.id_revendeur_prise) anomalie = true; // libérée entre-temps
  const quantite = commande.id_revendeur_prise ? commande.quantite_prise : stockEau.resteBon(bon);
  return { commande, bon, quantite, prix: Number(commande.prix_unitaire), id_client: commande.id_client, anomalie };
}

// Après l'enregistrement de la vente : commande livrée (livreur = revendeur), bon clôturé, historique « livrée »
async function terminerLivraison({ commande, bon, quantite, anomalie }, { venteTmp, revendeur }, t) {
  const nomRevendeur = nom(revendeur);
  await commande.update({
    statut: 'livrée',
    livreur: `${nomRevendeur} (revendeur)`.slice(0, 100),
    observation_livraison: anomalie ? 'Livrée par le revendeur après sa libération (à vérifier)' : 'Livrée par le revendeur',
    id_revendeur_prise: revendeur.id,
    quantite_prise: quantite,
    id_vente_tmp: venteTmp.id,
  }, { transaction: t });
  await stockEau.cloturerBon(bon.id, t);
  await historique(t, {
    commande, id_revendeur: revendeur.id, action: 'livree', quantite, id_user: revendeur.id, anomalie,
    motif: anomalie ? 'Livrée après sa libération' : null,
  });
}

// Livraisons acceptées après une libération, pour la page « À vérifier » (admin)
const livraisonsAVerifier = (verifiees = false) => CommandePrise.findAll({
  where: { action: 'livree', anomalie: true, anomalie_verifiee_par: verifiees ? { [Op.ne]: null } : null },
  include: [
    { model: Commande, as: 'commande', include: [{ model: Client, attributes: ['nom', 'prenom'] }] },
    { model: User, as: 'revendeur', attributes: ['nom', 'login'] },
  ],
  order: verifiees ? [['anomalie_verifiee_le', 'DESC']] : [['date_action', 'ASC']],
  ...(verifiees ? { limit: 20 } : {}),
});

// ── Fonctionnalité 3 : affichage sur le web ─────────────────────────────────────────────────────────────
const LIBELLE_ACTION = { prise: 'Prise en charge', renoncee: 'Renoncée par le revendeur', liberee: 'Libérée', livree: 'Livrée' };
const arrondi = n => Math.round((Number(n) || 0) * 100) / 100;

// Pour les listes de commandes : { id_commande: { prise, priseParNom, datePrise, livreeParRevendeur, paiement, historique } }
//   prise : prise par un revendeur et pas encore livrée ; paiement (livrée par un revendeur) : { montant, paye, reste, statut }
//   (paiements reçus du téléphone, ou de la vente officielle après la clôture : versements faits ensuite compris)
async function infosDesCommandes(commandes) {
  const ids = commandes.map(c => c.id);
  if (!ids.length) return {};
  const historiques = await CommandePrise.findAll({ where: { id_commande: { [Op.in]: ids } }, order: [['date_action', 'ASC'], ['id', 'ASC']] });
  const idsUsers = [...new Set([
    ...commandes.map(c => c.id_revendeur_prise), ...historiques.map(h => h.id_revendeur), ...historiques.map(h => h.id_user),
  ].filter(Boolean))];
  const users = idsUsers.length ? Object.fromEntries((await User.findAll({ where: { id: { [Op.in]: idsUsers } }, attributes: ['id', 'nom', 'login'] })).map(u => [u.id, u])) : {};
  const idsVentes = commandes.map(c => c.id_vente_tmp).filter(Boolean);
  const ventes = idsVentes.length ? await db.VenteTmp.findAll({ where: { id: { [Op.in]: idsVentes } } }) : [];
  const venteParId = Object.fromEntries(ventes.map(v => [v.id, v]));
  const payes = {};
  for (const v of ventes) {
    payes[v.id] = v.id_vente_officielle
      ? (await db.Paiement.sum('montant', { where: { id_vente: v.id_vente_officielle } })) || 0
      : (await db.PaiementTmp.sum('montant', { where: { id_vente: v.id } })) || 0;
  }
  const resultat = {};
  for (const c of commandes) {
    const v = c.id_vente_tmp ? venteParId[c.id_vente_tmp] : null;
    let paiement = null;
    if (v) {
      const montant = arrondi(v.montant);
      const paye = arrondi(payes[v.id]);
      const reste = arrondi(Math.max(montant - paye, 0));
      paiement = { montant, paye, reste, statut: reste <= 0 ? 'paye' : (paye > 0 ? 'partiel' : 'impaye') };
    }
    resultat[c.id] = {
      prise: Boolean(c.id_revendeur_prise && c.statut === 'en attente'),
      priseParNom: c.id_revendeur_prise ? nom(users[c.id_revendeur_prise]) : null,
      datePrise: c.date_prise || null,
      livreeParRevendeur: Boolean(v && c.statut === 'livrée'),
      paiement,
      historique: historiques.filter(h => h.id_commande === c.id).map(h => ({
        action: h.action,
        libelle: LIBELLE_ACTION[h.action] || h.action,
        revendeur: nom(users[h.id_revendeur]),
        par: h.id_user ? nom(users[h.id_user]) : null,
        quand: h.date_action,
        quantite: h.quantite,
        motif: h.motif,
        anomalie: Boolean(h.anomalie),
        verifiee: Boolean(h.anomalie_verifiee_par),
      })),
    };
  }
  return resultat;
}

// Refus à afficher sur le web quand une commande prise est modifiée, annulée, validée ou mise sur une feuille
async function messageSiPrise(commande, transaction) {
  if (!commande || !commande.id_revendeur_prise || commande.statut !== 'en attente') return null;
  const r = await User.findByPk(commande.id_revendeur_prise, { attributes: ['nom', 'login'], transaction });
  return `Cette commande est prise en charge par ${nom(r)} (revendeur) : libérez-la d’abord.`;
}

// Historique d'une commande (le plus récent d'abord)
async function historiqueDe(idCommande) {
  return CommandePrise.findAll({
    where: { id_commande: Number(idCommande) || 0 },
    include: [
      { model: User, as: 'revendeur', attributes: ['nom', 'login'] },
      { model: User, as: 'auteur', attributes: ['nom', 'login'] },
    ],
    order: [['date_action', 'DESC'], ['id', 'DESC']],
  });
}

module.exports = {
  ErreurPrise, raisonIndisponible, listePourRevendeur, prendre, renoncer, liberer, libererALaCloture, messageSiPrise, historiqueDe,
  preparerLivraison, terminerLivraison, livraisonsAVerifier, infosDesCommandes,
};
