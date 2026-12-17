// API de l'application de scan — production, pertes, inventaire, stock du moment (Étape 2, fonctionnalité 3).
// Droits : production = stock_sachet.produire, pertes = stock.perte, inventaire = stock.inventaire (usine, gestionnaire
// en secours) ; consultation = scan.consulter. L'annulation d'une perte reste sur le web (admin).
// Hors ligne : production et pertes portent un uuid (jamais comptées deux fois). Inventaire : en ligne obligatoire.
const crypto = require('crypto');
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const { aujourdhui, ajouterJours, timezone } = require('../services/rapport/periode');
const { heureOperation, marquerAnomalie, estUuid, ErreurScan, repondreErreur } = require('./scanController')._interne;
const serviceUsine = require('../services/serviceUsine');

const { sequelize, StockSachetEntree, MouvementStock, User } = db;

const fmt = n => Number(n || 0).toLocaleString('fr-FR').replace(/ | /g, ' ');

// Jour local ('YYYY-MM-DD') d'un instant, dans le fuseau de l'entreprise
const jourDe = date => new Intl.DateTimeFormat('en-CA', { timeZone: timezone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

// Début du jour local (UTC) : pour filtrer « les pertes du jour » sur date_operation
function debutDuJour(jour) {
  const [y, m, d] = jour.split('-').map(Number);
  // Niamey = UTC+1 sans heure d'été ; le décalage réel est calculé pour rester juste si le fuseau change
  const midiUtc = new Date(Date.UTC(y, m - 1, d, 12));
  const heureLocale = Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), hour: '2-digit', hourCycle: 'h23' }).format(midiUtc));
  return new Date(Date.UTC(y, m - 1, d, 12 - heureLocale));
}

const entierPositif = v => Number.isInteger(Number(v)) && Number(v) > 0 && String(v).trim() !== '';

// ── GET /api/scan/stock : stock du moment ────────────────────────────────────────
exports.stock = async (_req, res) => {
  try {
    const { physique, engage, disponible } = await stockEau.calculerStocks();
    return res.json({ success: true, data: { physique, engage, disponible } });
  } catch (err) {
    return repondreErreur(res, err, 'stock');
  }
};

// ── POST /api/scan/production : uuid, quantite, date_production (aujourd'hui ou la veille), observation, date_operation
exports.produire = async (req, res) => {
  try {
    const corps = req.body || {};
    if (!estUuid(corps.uuid)) throw new ErreurScan('Numéro de l’opération manquant (uuid) : mettez l’application à jour.');
    if (!entierPositif(corps.quantite)) throw new ErreurScan('La quantité produite doit être un nombre entier positif.');
    const { date: heure } = heureOperation(corps.date_operation);
    serviceUsine.verifierHeureDansService(req.serviceUsine, heure);

    // Date de production : le jour de la saisie ou la veille (travail de nuit) ; plus ancienne → sur le web
    const jourSaisie = jourDe(heure);
    const dateProduction = String(corps.date_production || jourSaisie).slice(0, 10);
    if (![jourSaisie, ajouterJours(jourSaisie, -1)].includes(dateProduction)) {
      throw new ErreurScan('Date de production : aujourd’hui ou hier seulement. Pour une date plus ancienne, passez par le web.');
    }

    const deja = await StockSachetEntree.findOne({ where: { uuid: corps.uuid } });
    if (deja) {
      return res.json({ success: true, deja_recu: true, message: 'Production déjà reçue : rien n’a été compté en plus.', data: { id: deja.id, quantite: deja.quantite, date_production: deja.date_production } });
    }
    let entree;
    try {
      entree = await StockSachetEntree.create({
        uuid: corps.uuid,
        quantite: Number(corps.quantite),
        date_production: dateProduction,
        observation: String(corps.observation || '').trim().slice(0, 500) || null,
        createdBy: req.scanUser.login,
        id_user: req.scanUser.id,
      });
    } catch (err) {
      // Deux envois simultanés du même uuid : le second voit la contrainte d'unicité
      if (err.name === 'SequelizeUniqueConstraintError') {
        const existante = await StockSachetEntree.findOne({ where: { uuid: corps.uuid } });
        return res.json({ success: true, deja_recu: true, message: 'Production déjà reçue : rien n’a été compté en plus.', data: { id: existante.id, quantite: existante.quantite, date_production: existante.date_production } });
      }
      throw err;
    }
    return res.json({
      success: true,
      deja_recu: false,
      message: `Production enregistrée : ${fmt(entree.quantite)} sachets.`,
      data: { id: entree.id, quantite: entree.quantite, date_production: entree.date_production },
    });
  } catch (err) {
    return repondreErreur(res, err, 'produire');
  }
};

// ── GET /api/scan/production : productions du jour (toutes personnes), avec le total ─
exports.productionsDuJour = async (_req, res) => {
  try {
    const jour = aujourdhui();
    const lignes = await StockSachetEntree.findAll({ where: { date_production: jour }, order: [['createdAt', 'DESC']] });
    return res.json({
      success: true,
      date: jour,
      total: lignes.reduce((s, l) => s + l.quantite, 0),
      data: lignes.map(l => ({ id: l.id, quantite: l.quantite, observation: l.observation, par: l.createdBy, heure: l.createdAt })),
    });
  } catch (err) {
    return repondreErreur(res, err, 'productionsDuJour');
  }
};

// ── POST /api/scan/pertes : uuid, quantite, motif, date_operation ─────────────────
// Reçue plus de 24 h après la saisie : enregistrée en anomalie (à vérifier), comme les retraits.
exports.perdre = async (req, res) => {
  try {
    const corps = req.body || {};
    if (!estUuid(corps.uuid)) throw new ErreurScan('Numéro de l’opération manquant (uuid) : mettez l’application à jour.');
    const { date, enRetard } = heureOperation(corps.date_operation);
    serviceUsine.verifierHeureDansService(req.serviceUsine, date);
    const existait = await MouvementStock.findOne({ where: { uuid: corps.uuid } });
    if (existait && existait.type !== 'perte') throw new ErreurScan('Numéro d’opération déjà utilisé par une autre opération.');
    const perte = await stockEau.enregistrerPerte({ quantite: corps.quantite, motif: corps.motif, id_user: req.scanUser.id, source: 'mobile', uuid: corps.uuid, date_operation: date });
    if (!existait && enRetard) await marquerAnomalie(perte, 'Reçue plus de 24 h après la saisie');
    return res.json({
      success: true,
      deja_recu: Boolean(existait),
      message: existait ? 'Perte déjà reçue : rien n’a été compté en plus.' : `Perte enregistrée : ${fmt(-perte.quantite)} sachets.`,
      data: { id: perte.id, quantite: -perte.quantite, motif: perte.motif, anomalie: Boolean(perte.anomalie) },
    });
  } catch (err) {
    return repondreErreur(res, err, 'perdre');
  }
};

// ── GET /api/scan/pertes : pertes du jour (annulations comprises, signalées) ──────
exports.pertesDuJour = async (_req, res) => {
  try {
    const jour = aujourdhui();
    const lignes = await MouvementStock.findAll({
      where: { type: 'perte', date_operation: { [Op.gte]: debutDuJour(jour), [Op.lt]: debutDuJour(ajouterJours(jour, 1)) } },
      include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
      order: [['date_operation', 'DESC']],
    });
    const pertes = lignes.filter(l => l.quantite < 0);
    // Annulations (faites par l'admin sur le web, éventuellement plus tard dans la journée)
    const annulations = pertes.length
      ? await MouvementStock.findAll({ where: { id_mouvement_annule: pertes.map(p => p.id) }, attributes: ['id_mouvement_annule'] })
      : [];
    const annulees = new Set(annulations.map(a => a.id_mouvement_annule));
    return res.json({
      success: true,
      date: jour,
      total: pertes.filter(p => !annulees.has(p.id)).reduce((s, p) => s - p.quantite, 0),
      data: pertes.map(p => ({
        id: p.id, quantite: -p.quantite, motif: p.motif, heure: p.date_operation,
        par: p.auteur ? (p.auteur.nom || p.auteur.login) : null, annulee: annulees.has(p.id), anomalie: Boolean(p.anomalie),
      })),
    });
  } catch (err) {
    return repondreErreur(res, err, 'pertesDuJour');
  }
};

// Nombre compté : entier positif ou nul
function lireComptage(v) {
  const n = Number(v);
  if (v === undefined || v === null || String(v).trim() === '' || !Number.isInteger(n) || n < 0) {
    throw new ErreurScan('Le nombre de sachets comptés doit être un nombre entier positif ou nul.');
  }
  return n;
}

// Inventaires déjà validés (double envoi) : mémoire courte, comme la session du web
const inventairesValides = new Map(); // uuid → id de l'inventaire
function memoriser(uuid, id) {
  inventairesValides.set(uuid, id);
  if (inventairesValides.size > 200) inventairesValides.delete(inventairesValides.keys().next().value);
}

// ── POST /api/scan/inventaire/verifier : stock_compte → stock calculé, écart, uuid à renvoyer ─
// On compte d'abord sans voir le chiffre du serveur ; l'écart n'est montré qu'après.
exports.verifierInventaire = async (req, res) => {
  try {
    const stock_compte = lireComptage(req.body && req.body.stock_compte);
    const { physique } = await stockEau.calculerStocks();
    return res.json({
      success: true,
      data: { stock_compte, stock_calcule: physique, ecart: stock_compte - physique, uuid: crypto.randomUUID() },
    });
  } catch (err) {
    return repondreErreur(res, err, 'verifierInventaire');
  }
};

// ── POST /api/scan/inventaire/valider : uuid, stock_compte, stock_calcule (montré), observation ─
// Refusé si le stock a bougé depuis la vérification (il faut recompter) ; écart → ajustement du stock.
exports.validerInventaire = async (req, res) => {
  try {
    const corps = req.body || {};
    if (!estUuid(corps.uuid)) throw new ErreurScan('Vérifiez d’abord le comptage.');
    const stock_compte = lireComptage(corps.stock_compte);
    if (inventairesValides.has(corps.uuid)) {
      return res.json({ success: true, deja_recu: true, message: 'Cet inventaire est déjà enregistré : rien n’a été compté en plus.', data: { id: inventairesValides.get(corps.uuid) } });
    }
    const calculeMontre = Number(corps.stock_calcule);
    const resultat = await sequelize.transaction(async t => {
      const { physique } = await stockEau.calculerStocks(t);
      if (physique !== calculeMontre) return { change: physique };
      const inventaire = await stockEau.enregistrerInventaire({ stock_compte, observation: String(corps.observation || '').trim().slice(0, 500), id_user: req.scanUser.id }, t);
      return { inventaire };
    });
    if (resultat.change !== undefined) {
      return res.status(409).json({
        success: false,
        message: 'Le stock a bougé depuis votre vérification (retrait, production…) : recomptez puis vérifiez à nouveau.',
        data: { stock_calcule: resultat.change },
      });
    }
    const inv = resultat.inventaire;
    memoriser(corps.uuid, inv.id);
    const message = inv.ecart === 0
      ? 'Inventaire enregistré : aucun écart.'
      : `Inventaire enregistré : écart de ${inv.ecart > 0 ? '+' : ''}${fmt(inv.ecart)} sachets, stock ajusté.`;
    return res.json({ success: true, deja_recu: false, message, data: { id: inv.id, stock_compte: inv.stock_compte, stock_calcule: inv.stock_calcule, ecart: inv.ecart } });
  } catch (err) {
    return repondreErreur(res, err, 'validerInventaire');
  }
};
