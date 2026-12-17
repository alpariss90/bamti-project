// API de l'application « BAMTI Usine » — tournées (Étape 3, fonctionnalité 5) : lire un code scanné (bon ou
// tournée), lire une tournée, départ (chargement), retour, liste du jour. EN LIGNE OBLIGATOIRE (une tournée fait
// sortir ou rentrer d'un coup les sachets de plusieurs clients : pas d'envoi groupé hors ligne).
// Droits : lecture = scan.consulter (usine, gestionnaire) ; départ / retour = stock.scanner (usine seule).
// Règles : services/tournees.js (décisions du 2026-11-27).
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const tournees = require('../services/tournees');
const { aujourdhui } = require('../services/rapport/periode');

const { User, Commande, Client, Reservation, Tournee, TourneeLigne } = db;

const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

function repondreErreur(res, err, contexte) {
  if (err instanceof tournees.ErreurTournee || err instanceof stockEau.ErreurStock) {
    const introuvable = /introuvable/i.test(err.message);
    return res.status(introuvable ? 404 : 400).json({ success: false, message: err.message });
  }
  console.error(`[Scan tournées] ${contexte} :`, err);
  return res.status(500).json({ success: false, message: 'Erreur serveur.' });
}

const nomUser = async id => {
  if (!id) return null;
  const u = await User.findByPk(id, { attributes: ['nom', 'login'] });
  return u ? u.nom || u.login : null;
};

// Détail d'une tournée pour l'application : en-tête, lignes (client, téléphone, adresse, prévu, reste actuel du bon,
// chargé, ramené, livré), totaux
async function detailTournee(tournee) {
  const ids = tournee.lignes.map(l => l.bon.origine_id);
  let infos = {};
  if (tournee.type === 'reservation') {
    const rs = await Reservation.findAll({ where: { id: { [Op.in]: ids } } });
    infos = Object.fromEntries(rs.map(r => [r.id, { client: r.nom_prenom, telephone: r.telephone, adresse: r.adresse, reference: `Réservation n° ${r.id}` }]));
  } else {
    const cs = await Commande.findAll({ where: { id: { [Op.in]: ids } }, include: [{ model: Client, attributes: ['nom', 'prenom'] }] });
    infos = Object.fromEntries(cs.map(c => [c.id, {
      client: c.Client ? `${c.Client.nom} ${c.Client.prenom || ''}`.trim() : null, telephone: c.telephone, adresse: null, reference: `Commande n° ${c.id}`,
    }]));
  }
  const totaux = tournees.totaux(tournee);
  return {
    id: tournee.id,
    code: tournee.code,
    code_affiche: stockEau.formaterCode(tournee.code),
    type: tournee.type,
    date: tournee.date_tournee,
    livreur: tournee.livreur,
    immatriculation: tournee.immatriculation,
    statut: tournee.statut,
    depart: tournee.date_depart ? { date: tournee.date_depart, par: await nomUser(tournee.id_user_depart) } : null,
    retour: tournee.date_retour ? { date: tournee.date_retour, par: await nomUser(tournee.id_user_retour), commentaire: tournee.commentaire_retour } : null,
    lignes: tournee.lignes.map(l => {
      const i = infos[l.bon.origine_id] || {};
      const charge = l.quantite_chargee;
      const ramene = l.quantite_ramenee;
      return {
        id: l.id,
        origine_id: l.bon.origine_id,
        client: l.bon.beneficiaire || i.client || '-',
        telephone: i.telephone || null,
        adresse: i.adresse || null,
        reference: i.reference || '',
        bon: stockEau.formaterCode(l.bon.code),
        prevu: l.quantite_prevue,
        // Bonus clients F4 : sachets offerts chargés en plus ; une commande part en entier (a_charger) ou pas du tout
        bonus: l.bonus || 0,
        a_charger: l.quantite_prevue + (l.bonus || 0),
        tout_ou_rien: tournee.type === 'commande',
        // Ce qu'on peut encore charger sur ce bon (il a pu être retiré à l'usine entre-temps)
        reste: ['ouvert', 'partiel'].includes(l.bon.statut) ? stockEau.resteBon(l.bon) : 0,
        charge,
        ramene,
        livre: charge !== null && ramene !== null ? charge - ramene : null,
      };
    }),
    totaux,
  };
}

// ── GET /api/scan/lire/:code : « bon » ou « tournée » (même format de QR) ─────────
exports.lire = async (req, res) => {
  try {
    const code = stockEau.normaliserCode(req.params.code);
    if (await stockEau.trouverBon(code)) return res.json({ success: true, type: 'bon', code });
    if (await Tournee.findOne({ where: { code }, attributes: ['id'] })) return res.json({ success: true, type: 'tournee', code });
    return res.status(404).json({ success: false, message: 'Numéro inconnu : ni un bon, ni une feuille de tournée. Vérifiez le numéro.' });
  } catch (err) {
    return repondreErreur(res, err, 'lire');
  }
};

// ── GET /api/scan/tournees/:code : détail d'une tournée ─────────────────────────
exports.tournee = async (req, res) => {
  try {
    return res.json({ success: true, data: await detailTournee(await tournees.trouverTournee(req.params.code)) });
  } catch (err) {
    return repondreErreur(res, err, 'tournee');
  }
};

// ── POST /api/scan/tournees/:code/depart : uuid, quantites { id_ligne: quantité } ─────────
exports.depart = async (req, res) => {
  try {
    const corps = req.body || {};
    if (!estUuid(corps.uuid)) return res.status(400).json({ success: false, message: 'Numéro de l’opération manquant (uuid) : mettez l’application à jour.' });
    const r = await tournees.depart({
      code: req.params.code, quantites: corps.quantites || {}, id_user: req.scanUser.id, source: 'mobile', uuid: corps.uuid,
    });
    const d = await detailTournee(r.tournee);
    return res.json({
      success: true,
      deja_enregistre: r.dejaEnregistre,
      message: r.dejaEnregistre ? 'Départ déjà enregistré : rien n’a été chargé en plus.' : `Départ enregistré : ${d.totaux.charge} sachets chargés.`,
      data: d,
    });
  } catch (err) {
    return repondreErreur(res, err, 'depart');
  }
};

// ── POST /api/scan/tournees/:code/retour : uuid, ramenes { id_ligne: quantité }, commentaire ─────
exports.retour = async (req, res) => {
  try {
    const corps = req.body || {};
    if (!estUuid(corps.uuid)) return res.status(400).json({ success: false, message: 'Numéro de l’opération manquant (uuid) : mettez l’application à jour.' });
    const r = await tournees.retour({
      code: req.params.code, ramenes: corps.ramenes || {}, id_user: req.scanUser.id, source: 'mobile', uuid: corps.uuid, commentaire: corps.commentaire,
    });
    const d = await detailTournee(r.tournee);
    return res.json({
      success: true,
      deja_enregistre: r.dejaEnregistre,
      message: r.dejaEnregistre
        ? 'Retour déjà enregistré : rien n’a été ramené en plus.'
        : `Retour enregistré : ${d.totaux.livre} sachets livrés, ${d.totaux.ramene} remis en stock.`,
      data: d,
    });
  } catch (err) {
    return repondreErreur(res, err, 'retour');
  }
};

// ── GET /api/scan/tournees : à charger (pas encore parties) et à rentrer (parties, y compris des jours d'avant) ──
exports.liste = async (_req, res) => {
  try {
    const actives = await Tournee.findAll({
      where: { statut: { [Op.in]: ['preparee', 'partie'] } },
      include: [{ model: TourneeLigne, as: 'lignes', attributes: ['quantite_prevue', 'bonus', 'quantite_chargee'] }],
      order: [['date_tournee', 'ASC'], ['id', 'ASC']],
    });
    const resume = t => ({
      code: t.code, code_affiche: stockEau.formaterCode(t.code), type: t.type, date: t.date_tournee,
      livreur: t.livreur, immatriculation: t.immatriculation, clients: t.lignes.length,
      sachets: t.lignes.reduce((s, l) => s + (t.statut === 'partie' ? l.quantite_chargee || 0 : l.quantite_prevue + (l.bonus || 0)), 0),
      en_retard: t.statut === 'partie' && String(t.date_tournee) < aujourdhui(),
    });
    return res.json({
      success: true,
      date: aujourdhui(),
      a_charger: actives.filter(t => t.statut === 'preparee').map(resume),
      a_rentrer: actives.filter(t => t.statut === 'partie').map(resume),
    });
  } catch (err) {
    return repondreErreur(res, err, 'liste');
  }
};

module.exports._interne = { detailTournee };
