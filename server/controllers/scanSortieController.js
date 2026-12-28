// API de l'application de scan — sorties chauffeur (fonctionnalité 5) : liste (à charger aujourd'hui, en ville),
// lecture d'une sortie par le numéro de son bon, chargement en totalité, retour (sachets ramenés).
// EN LIGNE OBLIGATOIRE : pas d'envoi groupé hors ligne (le bon de sortie est refusé par /api/scan/sync).
// Mêmes règles que l'écran web « Retrait de sachets » : services/sortiesChauffeur.js.
// Droits : liste et lecture = scan.consulter (usine, gestionnaire) ; charger = sorties.charger ; retour = sorties.retour.
const { Op } = require('sequelize');
const db = require('../models');
const sc = require('../services/sortiesChauffeur');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');

const { SortieChauffeur, BonEnlevement } = db;

const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

function repondreErreur(res, err, contexte) {
  if (err instanceof sc.ErreurSortie || err instanceof stockEau.ErreurStock) {
    return res.status(400).json({ success: false, message: err.message });
  }
  console.error(`[Scan sorties] ${contexte} :`, err);
  return res.status(500).json({ success: false, message: 'Erreur serveur.' });
}

// Sortie → données pour l'application (avec ce qu'on peut faire maintenant)
function detail(s) {
  const code = s.bon ? s.bon.code : null;
  const duJour = String(s.date_sortie) === aujourdhui();
  let raison = null; // pourquoi rien n'est à faire (null : une action est possible)
  if (s.statut === 'annulee') raison = 'Cette sortie a été annulée par l’admin : ne chargez rien.';
  else if (s.statut === 'autorisee' && !duJour) raison = `Cette sortie était prévue le ${String(s.date_sortie).split('-').reverse().join('/')} : elle ne se charge plus. L’admin doit l’annuler et en créer une nouvelle.`;
  else if (s.statut === 'rentree' || s.statut === 'repartie') raison = 'Retour déjà fait : le bureau répartit les ventes.';
  return {
    id: s.id,
    code,
    code_affiche: code ? stockEau.formaterCode(code) : null,
    date_sortie: s.date_sortie,
    chauffeur: s.chauffeur,
    immatriculation: s.immatriculation,
    quantite: s.quantite,
    statut: s.statut,
    statut_libelle: sc.STATUTS[s.statut] || s.statut,
    ramene: s.ramene,
    consomme: sc.consomme(s),
    a_charger: s.statut === 'autorisee' && duJour,
    retour_a_faire: s.statut === 'chargee',
    raison,
  };
}

const avecBon = { model: BonEnlevement, as: 'bon', attributes: ['code'] };

// ── GET /api/scan/sorties : à charger (autorisées du jour) et en ville (chargées, tous jours) ──
exports.liste = async (_req, res) => {
  try {
    const sorties = await SortieChauffeur.findAll({
      where: {
        [Op.or]: [
          { statut: 'autorisee', date_sortie: aujourdhui() },
          { statut: 'chargee' },
        ],
      },
      include: [avecBon],
      order: [['date_sortie', 'ASC'], ['id', 'ASC']],
    });
    const lignes = sorties.map(detail);
    return res.json({
      success: true,
      date: aujourdhui(),
      a_charger: lignes.filter(s => s.a_charger),
      en_ville: lignes.filter(s => s.retour_a_faire),
    });
  } catch (err) {
    return repondreErreur(res, err, 'liste');
  }
};

// ── GET /api/scan/sorties/:code : sortie du bon scanné (404 si ce n'est pas un bon de sortie) ──
exports.lire = async (req, res) => {
  try {
    const sortie = await sc.trouverParCode(req.params.code);
    if (!sortie) return res.status(404).json({ success: false, message: 'Ce bon n’est pas un bon de sortie chauffeur.' });
    return res.json({ success: true, data: detail(sortie) });
  } catch (err) {
    return repondreErreur(res, err, 'lire');
  }
};

// Sortie relue avec son bon, pour la réponse
const relire = id => SortieChauffeur.findByPk(id, { include: [avecBon] });

// ── POST /api/scan/sorties/charger : code, uuid ─────────────────────────────────
exports.charger = async (req, res) => {
  try {
    const { code, uuid } = req.body || {};
    if (!code) return res.status(400).json({ success: false, message: 'Scannez ou tapez le numéro du bon.' });
    const s = await sc.charger({ code, id_user: req.scanUser.id, source: 'mobile', uuid: estUuid(uuid) ? uuid : undefined });
    return res.json({
      success: true,
      message: `Sortie n° ${s.id} chargée : ${fmt(s.quantite)} sachets remis à ${s.chauffeur} (${s.immatriculation}).`,
      data: detail(await relire(s.id)),
    });
  } catch (err) {
    return repondreErreur(res, err, 'charger');
  }
};

// ── POST /api/scan/sorties/retour : code, ramene, commentaire, uuid ───────────────
exports.retour = async (req, res) => {
  try {
    const { code, ramene, commentaire, uuid } = req.body || {};
    if (!code) return res.status(400).json({ success: false, message: 'Scannez ou tapez le numéro du bon.' });
    const s = await sc.enregistrerRetour({
      code, ramene, commentaire, id_user: req.scanUser.id, source: 'mobile', uuid: estUuid(uuid) ? uuid : undefined,
    });
    return res.json({
      success: true,
      message: `Retour de la sortie n° ${s.id} enregistré : ${fmt(s.ramene)} sachet(s) ramené(s), remis en stock. Consommés en ville : ${fmt(sc.consomme(s))}.`,
      data: detail(await relire(s.id)),
    });
  } catch (err) {
    return repondreErreur(res, err, 'retour');
  }
};
