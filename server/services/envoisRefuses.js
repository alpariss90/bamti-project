// Envois refusés à la synchronisation de l'application revendeur — correction G1, fonctionnalité 1 (2026-12-03).
// Chaque vente ou versement refusé est gardé (une ligne par uuid : contenu envoyé, dernier motif, nombre d'envois) pour
// que le gestionnaire décide (fonctionnalité 2) et que le téléphone sache quoi en faire (fonctionnalité 3) :
//   - en_attente : la réponse de la synchronisation l'indique (le téléphone affiche « Refusée : motif ») ;
//   - rejetee : renvoyé comme « rejeté » (le téléphone le retire de sa file) — un versement d'une vente rejetée l'est aussi ;
//   - acceptee : forcée par le gestionnaire (l'élément existe : « déjà reçu ») ou passée à un nouvel envoi.
const { Op } = require('sequelize');
const db = require('../models');

const { sequelize, EnvoiRefuse, VenteTmp, ClientTmp, Client, JourneeRevendeur, User } = db;

class ErreurEnvoi extends Error {}

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100;
const nomUser = u => (u ? u.nom || u.login : '-');

// Fiche renvoyée au téléphone
const fiche = r => ({ uuid: r.uuid, type: r.type, statut: r.statut, motif: r.motif, motif_decision: r.motif_decision || null });

// Refus d'un élément (création, ou mise à jour : dernier motif, nombre d'envois). Un élément déjà décidé garde sa décision.
async function noterRefus({ uuid, id_revendeur, type, contenu, motif, vente_uuid = null }, t) {
  const maintenant = new Date();
  const texte = String(motif || 'refusé').slice(0, 500);
  const existant = await EnvoiRefuse.findOne({ where: { uuid }, transaction: t, lock: t.LOCK.UPDATE });
  if (existant) {
    const maj = { nb_envois: existant.nb_envois + 1, dernier_envoi: maintenant };
    if (existant.statut === 'en_attente') maj.motif = texte;
    // Une acceptation automatique (nouvel envoi passé) puis un nouveau refus : de nouveau en attente
    if (existant.statut === 'acceptee' && !existant.decide_par) Object.assign(maj, { statut: 'en_attente', motif: texte, decide_le: null, motif_decision: null });
    await existant.update(maj, { transaction: t });
    return existant;
  }
  return EnvoiRefuse.create({
    uuid, id_revendeur, type, vente_uuid, contenu: JSON.stringify(contenu || {}), motif: texte,
    statut: 'en_attente', nb_envois: 1, premier_envoi: maintenant, dernier_envoi: maintenant,
  }, { transaction: t });
}

// Élément rejeté par le gestionnaire (ou dont la vente l'a été) : la ligne, sinon null
async function rejete(uuid, t) {
  const r = await EnvoiRefuse.findOne({ where: { uuid, statut: 'rejetee' }, transaction: t });
  return r || null;
}

// Versement d'une vente rejetée : rejeté aussi (noté s'il ne l'était pas encore)
async function rejeterVersementDeVenteRejetee({ uuid, id_revendeur, contenu, vente_uuid }, venteRejetee, t) {
  const maintenant = new Date();
  const motif = 'La vente de ce versement a été rejetée par le gestionnaire.';
  const existant = await EnvoiRefuse.findOne({ where: { uuid }, transaction: t, lock: t.LOCK.UPDATE });
  if (existant) {
    if (existant.statut !== 'rejetee') {
      await existant.update({
        statut: 'rejetee', motif_decision: venteRejetee.motif_decision, decide_par: venteRejetee.decide_par, decide_le: maintenant,
        nb_envois: existant.nb_envois + 1, dernier_envoi: maintenant,
      }, { transaction: t });
    }
    return existant;
  }
  return EnvoiRefuse.create({
    uuid, id_revendeur, type: 'versement', vente_uuid, contenu: JSON.stringify(contenu || {}), motif,
    statut: 'rejetee', nb_envois: 1, premier_envoi: maintenant, dernier_envoi: maintenant,
    decide_par: venteRejetee.decide_par, decide_le: maintenant, motif_decision: venteRejetee.motif_decision,
  }, { transaction: t });
}

// Élément enfin accepté à un nouvel envoi (la règle ne le bloque plus) : la ligne en attente passe « acceptée »
async function noterAcceptation(uuid, t) {
  const r = await EnvoiRefuse.findOne({ where: { uuid, statut: 'en_attente' }, transaction: t });
  if (r) await r.update({ statut: 'acceptee', decide_le: new Date(), motif_decision: 'Acceptée à un nouvel envoi' }, { transaction: t });
}

// ── Fonctionnalité 2 : page « Envois refusés » (gestionnaire, admin) ─────────────────────────────────────────
// Forcer l'acceptation : seulement une vente refusée pour reste à vendre insuffisant, ou une livraison de commande
// refusée (enregistrée comme vente normale, sans toucher à la commande). Tout le reste : rejeter.
const contenuDe = r => { try { return JSON.parse(r.contenu || '{}'); } catch (_e) { return {}; } };

function estForcable(r) {
  if (r.type !== 'vente' || r.statut !== 'en_attente') return false;
  if (/il ne reste que/i.test(r.motif)) return true;
  return Boolean(contenuDe(r).id_commande) && /voyez le gestionnaire/i.test(r.motif);
}

// Client d'une vente envoyée : client saisi sur un téléphone (uuid) ou client officiel (copié en client d'attente)
async function clientTmpDe(v, t) {
  if (v.client_uuid) return ClientTmp.findOne({ where: { uuid: v.client_uuid }, transaction: t });
  if (!v.id_client) return null;
  const existant = await ClientTmp.findByPk(Number(v.id_client), { transaction: t });
  if (existant) return existant;
  const officiel = await Client.findByPk(Number(v.id_client), { transaction: t });
  if (!officiel) return null;
  return ClientTmp.create({
    id: officiel.id, nom: officiel.nom, prenom: officiel.prenom, telephone: officiel.telephone || null, adresse: officiel.adresse || null,
  }, { transaction: t });
}

// Envois pour la page : en attente (les plus anciens d'abord) et 50 dernières décisions
async function pourLaPage() {
  const [attente, decides] = await Promise.all([
    EnvoiRefuse.findAll({ where: { statut: 'en_attente' }, include: [{ model: User, as: 'revendeur', attributes: ['nom', 'login'] }], order: [['premier_envoi', 'ASC']] }),
    EnvoiRefuse.findAll({
      where: { statut: { [Op.ne]: 'en_attente' }, decide_par: { [Op.ne]: null } },
      include: [{ model: User, as: 'revendeur', attributes: ['nom', 'login'] }, { model: User, as: 'decideur', attributes: ['nom', 'login'] }],
      order: [['decide_le', 'DESC']], limit: 50,
    }),
  ]);
  const tous = [...attente, ...decides];
  // Noms des clients
  const idsClients = [...new Set(tous.map(r => contenuDe(r).id_client).filter(Boolean).map(Number))];
  const uuidsClients = [...new Set(tous.map(r => contenuDe(r).client_uuid).filter(Boolean))];
  const clients = idsClients.length ? await Client.findAll({ where: { id: { [Op.in]: idsClients } }, attributes: ['id', 'nom', 'prenom'] }) : [];
  const clientsTmp = uuidsClients.length ? await ClientTmp.findAll({ where: { uuid: { [Op.in]: uuidsClients } }, attributes: ['uuid', 'nom', 'prenom'] }) : [];
  const nomClient = c => (c ? [c.nom, c.prenom].filter(Boolean).join(' ') : null);
  const parId = Object.fromEntries(clients.map(c => [c.id, nomClient(c)]));
  const parUuid = Object.fromEntries(clientsTmp.map(c => [c.uuid, nomClient(c)]));
  // Ventes des versements : envoyée (ventes_tmp) ou elle-même refusée
  const uuidsVentes = [...new Set(tous.filter(r => r.type === 'versement').map(r => r.vente_uuid).filter(Boolean))];
  const ventesTmp = uuidsVentes.length ? await VenteTmp.findAll({ where: { uuid: { [Op.in]: uuidsVentes } } }) : [];
  const ventesRefusees = uuidsVentes.length ? await EnvoiRefuse.findAll({ where: { uuid: { [Op.in]: uuidsVentes } } }) : [];
  // Argent encaissé sur une vente refusée : ses versements refusés (à récupérer si la vente est rejetée)
  const versementsDe = Object.create(null);
  for (const r of await EnvoiRefuse.findAll({ where: { type: 'versement', vente_uuid: { [Op.in]: attente.filter(a => a.type === 'vente').map(a => a.uuid) } } })) {
    versementsDe[r.vente_uuid] = arrondi((versementsDe[r.vente_uuid] || 0) + Number(contenuDe(r).montant || 0));
  }
  const decrire = r => {
    const c = contenuDe(r);
    const base = {
      ligne: r, revendeur: nomUser(r.revendeur), decideur: nomUser(r.decideur), contenu: c,
      forcable: estForcable(r),
    };
    if (r.type === 'vente') {
      return {
        ...base,
        client: parUuid[c.client_uuid] || parId[Number(c.id_client)] || '-',
        quantite: Number(c.quantite), prix: Number(c.prix_unitaire), montant: arrondi(Number(c.quantite) * Number(c.prix_unitaire)),
        paiement: c.type_paiement === 'echellonner' ? 'Échelonné' : 'Total',
        date: c.date_vente, commande: c.id_commande || null, encaisse: versementsDe[r.uuid] || 0,
      };
    }
    const vt = ventesTmp.find(v => v.uuid === r.vente_uuid);
    const vr = ventesRefusees.find(v => v.uuid === r.vente_uuid);
    const cv = vr ? contenuDe(vr) : null;
    return {
      ...base,
      montant: arrondi(c.montant), date: c.date,
      vente: vt ? `Vente du ${vt.date_vente} (${vt.quantite} sachets, ${arrondi(vt.montant)} F)` : (cv ? `Vente refusée du ${cv.date_vente} (${cv.quantite} sachets)` : 'Vente inconnue'),
    };
  };
  return { attente: attente.map(decrire), decides: decides.map(decrire) };
}

// Forcer l'acceptation d'une vente (gestionnaire, admin) : enregistrée comme si le téléphone venait de l'envoyer
async function forcer({ id, id_user }) {
  return sequelize.transaction(async t => {
    const r = await EnvoiRefuse.findByPk(Number(id) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!r || r.statut !== 'en_attente') throw new ErreurEnvoi('Cet envoi n’est plus en attente de décision.');
    if (!estForcable(r)) throw new ErreurEnvoi('Ce refus ne peut pas être forcé : rejetez-le.');
    const v = contenuDe(r);
    if (!(await VenteTmp.findOne({ where: { uuid: r.uuid }, transaction: t }))) {
      const journee = await JourneeRevendeur.findOne({ where: { id_user: r.id_revendeur, date_journee: v.date_vente }, transaction: t });
      if (journee && journee.statut !== 'ouverte') {
        throw new ErreurEnvoi('La journée de ce revendeur est clôturée : rejetez cet envoi et enregistrez la vente sur le web (Ventes).');
      }
      const quantite = Number(v.quantite);
      const prix = Number(v.prix_unitaire);
      if (!Number.isInteger(quantite) || quantite <= 0 || !(prix > 0)) throw new ErreurEnvoi('Quantité ou prix invalide : rejetez cet envoi.');
      const client = await clientTmpDe(v, t);
      if (!client) throw new ErreurEnvoi('Client introuvable : rejetez cet envoi.');
      await VenteTmp.create({
        uuid: r.uuid,
        type_vente: v.type_vente === 'livrer' ? 'livrer' : 'usine',
        quantite,
        prix_unitaire: prix,
        montant: arrondi(quantite * prix),
        id_client: client.id,
        type_paiement: v.type_paiement === 'echellonner' ? 'echellonner' : 'total',
        date_vente: v.date_vente,
        user: r.id_revendeur,
        observation: `${v.observation ? `${v.observation} — ` : ''}acceptée par le gestionnaire (forcée)`.slice(0, 255),
        id_commande: null, // une livraison forcée ne touche pas à la commande
      }, { transaction: t });
    }
    await r.update({ statut: 'acceptee', decide_par: id_user, decide_le: new Date(), motif_decision: 'Forcée par le gestionnaire' }, { transaction: t });
    return r;
  });
}

// Rejeter (gestionnaire, admin) : motif obligatoire ; les versements d'une vente rejetée le sont aussi
async function rejeter({ id, motif, id_user }) {
  const raison = String(motif || '').trim().slice(0, 255);
  if (!raison) throw new ErreurEnvoi('Indiquez pourquoi vous rejetez cet envoi.');
  return sequelize.transaction(async t => {
    const r = await EnvoiRefuse.findByPk(Number(id) || 0, { transaction: t, lock: t.LOCK.UPDATE });
    if (!r || r.statut !== 'en_attente') throw new ErreurEnvoi('Cet envoi n’est plus en attente de décision.');
    const decision = { statut: 'rejetee', decide_par: id_user, decide_le: new Date(), motif_decision: raison };
    await r.update(decision, { transaction: t });
    if (r.type === 'vente') {
      await EnvoiRefuse.update(decision, { where: { type: 'versement', vente_uuid: r.uuid, statut: 'en_attente' }, transaction: t });
    }
    return r;
  });
}

// Envois forcés à vérifier par l'admin (page « À vérifier »)
const forcesAVerifier = (verifies = false) => EnvoiRefuse.findAll({
  where: { statut: 'acceptee', decide_par: { [Op.ne]: null }, verifie_par: verifies ? { [Op.ne]: null } : null },
  include: [{ model: User, as: 'revendeur', attributes: ['nom', 'login'] }, { model: User, as: 'decideur', attributes: ['nom', 'login'] }],
  order: verifies ? [['verifie_le', 'DESC']] : [['decide_le', 'ASC']],
  ...(verifies ? { limit: 20 } : {}),
});

async function marquerForceVerifie({ id, commentaire, id_user }) {
  const texte = String(commentaire || '').trim();
  if (!texte) throw new ErreurEnvoi('Écrivez ce que vous avez constaté.');
  const r = await EnvoiRefuse.findByPk(Number(id) || 0);
  if (!r || r.statut !== 'acceptee' || !r.decide_par) throw new ErreurEnvoi('Envoi forcé introuvable.');
  if (r.verifie_par) throw new ErreurEnvoi('Cet envoi a déjà été vérifié.');
  await r.update({ verifie_par: id_user, verifie_le: new Date(), verifie_commentaire: texte.slice(0, 500) });
  return r;
}

module.exports = {
  ErreurEnvoi, fiche, noterRefus, rejete, rejeterVersementDeVenteRejetee, noterAcceptation,
  contenuDe, estForcable, pourLaPage, forcer, rejeter, forcesAVerifier, marquerForceVerifie,
};
