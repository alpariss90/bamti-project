// API de l'application de scan (Étape 2, fonctionnalité 1) : connexion (usine, gestionnaire), lecture d'un bon,
// retrait et retour de sachets, copie des bons ouverts (hors ligne), envoi groupé des opérations faites hors ligne,
// opérations du jour. Règles : services/stockEau.js (déjà testées). Droits : config/permissions.js.
//
// Heure d'une opération (date_operation, heure du scan sur le téléphone) :
//   - plus de 5 minutes dans le futur → refusée ;
//   - plus de 7 jours de retard → refusée ;
//   - arrivée plus de 24 h après le scan → acceptée mais marquée en anomalie.
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const { aLaPermission } = require('../middleware/autorise');
const { PROFILS_SCAN, JWT_SECRET } = require('../middleware/authScan');
const { journaliserConnexion } = require('../utils/journalConnexion');
const serviceUsine = require('../services/serviceUsine');

const { User, Client, BonEnlevement, MouvementStock, StockSachetEntree, Tournee } = db;

const DUREE_JETON = process.env.JWT_EXPIRES_IN || '7d';
const AVANCE_MAX_MS = 5 * 60 * 1000;
const RETARD_MAX_MS = 7 * 24 * 3600 * 1000;
const RETARD_ANOMALIE_MS = 24 * 3600 * 1000;

// Droits utiles à l'application (elle affiche les écrans selon cette liste)
const DROITS_APPLICATION = ['scan.consulter', 'stock.scanner', 'journees_revendeur.charger', 'journees_revendeur.retour',
  'stock_sachet.produire', 'stock.perte', 'stock.inventaire', 'sorties.charger', 'sorties.retour'];

const LIBELLES_ORIGINE = {
  vente: 'Vente', commande: 'Commande', reservation: 'Réservation', ticket: 'Ticket',
  carte_famille: 'Carte famille', carte_prepaye: 'Carte client prépayé', revendeur: 'Chargement revendeur', sortie: 'Sortie chauffeur',
};

const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

class ErreurScan extends Error {}

// Heure de l'opération envoyée par le téléphone : { date, enRetard }
function heureOperation(valeur, maintenant = new Date()) {
  if (valeur === undefined || valeur === null || valeur === '') return { date: maintenant, enRetard: false };
  const date = new Date(valeur);
  if (Number.isNaN(date.getTime())) throw new ErreurScan('Heure de l’opération invalide.');
  const ecart = maintenant.getTime() - date.getTime();
  if (ecart < -AVANCE_MAX_MS) throw new ErreurScan('Heure de l’opération dans le futur : vérifiez l’heure du téléphone.');
  if (ecart > RETARD_MAX_MS) throw new ErreurScan('Opération de plus de 7 jours : elle ne peut plus être envoyée.');
  return { date, enRetard: ecart > RETARD_ANOMALIE_MS };
}

// Marque un mouvement en anomalie (ex. reçu plus de 24 h après le scan), sans effacer le motif existant
async function marquerAnomalie(mouvement, raison) {
  const motif = [mouvement.motif, raison].filter(Boolean).join(' — ').slice(0, 255);
  await mouvement.update({ anomalie: true, motif });
}

function repondreErreur(res, err, contexte) {
  if (err instanceof stockEau.ErreurStock || err instanceof ErreurScan || err instanceof serviceUsine.ErreurService) {
    return res.status(400).json({ success: false, message: err.message });
  }
  console.error(`[Scan] ${contexte} :`, err);
  return res.status(500).json({ success: false, message: 'Erreur serveur.' });
}

const nomAuteur = u => (u ? (u.nom || u.login) : null);

// ── POST /api/scan/auth/login : login, password ─────────────────────────────────
exports.login = async (req, res) => {
  const { login, password } = req.body || {};
  if (!login || !password) return res.status(400).json({ success: false, message: 'Login et mot de passe requis.' });
  try {
    const user = await User.findOne({ where: { login } });
    if (!user) return res.status(401).json({ success: false, message: 'Login ou mot de passe incorrect.' });
    if (!user.isActive) return res.status(403).json({ success: false, message: 'Compte désactivé. Contactez l’administrateur.' });
    if (!PROFILS_SCAN.includes(user.profil)) {
      return res.status(403).json({ success: false, message: 'Application réservée à l’usine et au gestionnaire.' });
    }
    if (!(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ success: false, message: 'Login ou mot de passe incorrect.' });
    }
    const token = jwt.sign({ id: user.id, nom: user.nom, login: user.login, profil: user.profil, app: 'scan' }, JWT_SECRET, { expiresIn: DUREE_JETON });
    await journaliserConnexion(req, user.id, 'connexion', 'mobile');
    return res.json({
      success: true,
      token,
      user: { id: user.id, nom: user.nom, login: user.login, profil: user.profil },
      droits: DROITS_APPLICATION.filter(d => aLaPermission(user.profil, d)),
      // Services de l'usine (2026-12-12) : état du service de la personne
      service: await serviceUsine.etatPour(user),
    });
  } catch (err) {
    console.error('[Scan] login :', err);
    return res.status(500).json({ success: false, message: 'Erreur serveur.' });
  }
};

// ── POST /api/scan/auth/change-password : current_password, new_password ────────
// En ligne obligatoire. Mêmes règles que l'application revendeur ; le mot de passe change pour le compte entier
// (il vaut aussi pour le web).
exports.changerMotDePasse = async (req, res) => {
  const { current_password: actuel, new_password: nouveau } = req.body || {};
  if (!actuel || !nouveau) return res.status(400).json({ success: false, message: 'Tapez le mot de passe actuel et le nouveau.' });
  if (String(nouveau).length < 4) return res.status(400).json({ success: false, message: 'Le nouveau mot de passe doit contenir au moins 4 caractères.' });
  if (actuel === nouveau) return res.status(400).json({ success: false, message: 'Le nouveau mot de passe doit être différent de l’actuel.' });
  try {
    const user = await User.findByPk(req.scanUser.id);
    if (!(await bcrypt.compare(String(actuel), user.password))) {
      // 400 et non 401 : l'application déconnecte sur 401 (session expirée)
      return res.status(400).json({ success: false, message: 'Mot de passe actuel incorrect.' });
    }
    await user.update({ password: await bcrypt.hash(String(nouveau), 10) });
    return res.json({ success: true, message: 'Mot de passe changé. Utilisez-le désormais ici et sur le web.' });
  } catch (err) {
    console.error('[Scan] changerMotDePasse :', err);
    return res.status(500).json({ success: false, message: 'Erreur serveur.' });
  }
};

// Détail d'un bon pour l'application
async function detailBon(bon) {
  const [client, mouvements] = await Promise.all([
    bon.id_client ? Client.findByPk(bon.id_client, { attributes: ['nom', 'prenom', 'telephone'] }) : null,
    MouvementStock.findAll({
      where: { id_bon: bon.id },
      include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
      order: [['date_operation', 'DESC']],
      limit: 10,
    }),
  ]);
  const dernierRetrait = mouvements.find(m => m.type === 'enlevement');
  return {
    code: bon.code,
    code_affiche: stockEau.formaterCode(bon.code),
    origine_type: bon.origine_type,
    origine: `${LIBELLES_ORIGINE[bon.origine_type] || bon.origine_type}${bon.origine_id ? ` n° ${bon.origine_id}` : ''}`,
    date_bon: bon.date_bon,
    beneficiaire: bon.beneficiaire,
    telephone: client ? client.telephone : null,
    quantite_due: bon.quantite_due,
    quantite_enlevee: bon.quantite_enlevee,
    reste: bon.statut === 'annule' || bon.statut === 'cloture' ? 0 : stockEau.resteBon(bon),
    statut: bon.statut,
    // Un bon de revendeur se charge par les routes des revendeurs (en totalité)
    est_revendeur: bon.origine_type === 'revendeur',
    // Un bon de sortie chauffeur se charge et se rentre par les routes des sorties (en ligne, en totalité)
    est_sortie: bon.origine_type === 'sortie',
    dernier_retrait: dernierRetrait ? { date: dernierRetrait.date_operation, par: nomAuteur(dernierRetrait.auteur), quantite: -dernierRetrait.quantite } : null,
    historique: mouvements.map(m => ({
      type: m.type, quantite: Math.abs(m.quantite), date: m.date_operation, par: nomAuteur(m.auteur),
      source: m.source, anomalie: m.anomalie,
    })),
  };
}

// ── GET /api/scan/bons/:code ───────────────────────────────────────────────────
exports.lireBon = async (req, res) => {
  try {
    const bon = await stockEau.trouverBon(req.params.code);
    if (!bon) return res.status(404).json({ success: false, message: 'Bon introuvable. Vérifiez le numéro.' });
    return res.json({ success: true, data: await detailBon(bon) });
  } catch (err) {
    return repondreErreur(res, err, 'lireBon');
  }
};

// Retrait ou retour en ligne (le conflit est refusé ; hors ligne il passe par /sync)
// Retour sur un bon depuis l'application : motif obligatoire (décision du 2026-11-26, Étape 2 F5)
function motifRetour(motif) {
  const m = String(motif || '').trim();
  if (!m) throw new ErreurScan('Indiquez le motif du retour.');
  return m.slice(0, 255);
}

function operationEnLigne(action) {
  return async (req, res) => {
    try {
      const { code, quantite, uuid, motif } = req.body || {};
      const { date, enRetard } = heureOperation(req.body && req.body.date_operation);
      serviceUsine.verifierHeureDansService(req.serviceUsine, date);
      const donnees = {
        code, quantite, id_user: req.scanUser.id, source: 'mobile',
        uuid: estUuid(uuid) ? uuid : undefined, date_operation: date,
      };
      const r = action === 'enlever'
        ? await stockEau.enlever(donnees)
        : await stockEau.retourner({ ...donnees, motif: motifRetour(motif) });
      if (enRetard && !r.dejaEnregistre) await marquerAnomalie(r.mouvement, 'reçu plus de 24 h après le scan');
      return res.json({ success: true, deja_enregistre: r.dejaEnregistre, data: await detailBon(await r.bon.reload()) });
    } catch (err) {
      return repondreErreur(res, err, action);
    }
  };
}

// ── POST /api/scan/bons/enlever : code, quantite, uuid, date_operation ─────────────
exports.enlever = operationEnLigne('enlever');

// ── POST /api/scan/bons/retourner : code, quantite, motif, uuid, date_operation ────
exports.retourner = operationEnLigne('retourner');

// ── GET /api/scan/bons-ouverts : copie pour le hors ligne ──────────────────────────
exports.bonsOuverts = async (_req, res) => {
  try {
    const bons = await BonEnlevement.findAll({
      where: { statut: { [Op.in]: ['ouvert', 'partiel'] } },
      attributes: ['code', 'origine_type', 'origine_id', 'beneficiaire', 'quantite_due', 'quantite_enlevee', 'statut', 'date_bon'],
      order: [['date_bon', 'ASC'], ['id', 'ASC']],
    });
    return res.json({
      success: true,
      genere_le: new Date().toISOString(),
      data: bons.map(b => ({
        code: b.code, origine_type: b.origine_type, origine_id: b.origine_id, beneficiaire: b.beneficiaire,
        quantite_due: b.quantite_due, quantite_enlevee: b.quantite_enlevee, reste: stockEau.resteBon(b),
        statut: b.statut, date_bon: b.date_bon, est_revendeur: b.origine_type === 'revendeur',
        est_sortie: b.origine_type === 'sortie',
      })),
    });
  } catch (err) {
    return repondreErreur(res, err, 'bonsOuverts');
  }
};

// ── POST /api/scan/sync : { operations: [{ uuid, type: 'enlever' | 'retourner', code, quantite, motif, date_operation }] }
// Opérations faites hors ligne : les sachets sont déjà partis (ou revenus). Un conflit (bon soldé, annulé, dépassement)
// est accepté mais marqué en anomalie, jamais refusé. Réponse : acceptes (uuid), anomalies (uuid + raison), erreurs.
exports.sync = async (req, res) => {
  const operations = req.body && req.body.operations;
  if (!Array.isArray(operations)) return res.status(400).json({ success: false, message: 'Données invalides.' });
  const resultat = { acceptes: [], deja_recus: 0, anomalies: [], erreurs: [] };

  for (const op of operations) {
    try {
      if (!estUuid(op.uuid)) throw new ErreurScan('identifiant (uuid) manquant : mettez l’application à jour');
      if (!['enlever', 'retourner'].includes(op.type)) throw new ErreurScan(`type d’opération inconnu : ${op.type}`);
      const { date, enRetard } = heureOperation(op.date_operation);
      serviceUsine.verifierHeureDansService(req.serviceUsine, date);
      const donnees = {
        code: op.code, quantite: op.quantite, id_user: req.scanUser.id, source: 'mobile',
        uuid: op.uuid, date_operation: date, accepterDepassement: true,
      };
      const r = op.type === 'enlever'
        ? await stockEau.enlever(donnees)
        : await stockEau.retourner({ ...donnees, motif: motifRetour(op.motif) });
      resultat.acceptes.push(op.uuid);
      if (r.dejaEnregistre) {
        resultat.deja_recus++;
        continue;
      }
      if (enRetard) await marquerAnomalie(r.mouvement, 'reçu plus de 24 h après le scan');
      if (r.mouvement.anomalie) resultat.anomalies.push({ uuid: op.uuid, code: op.code, raison: r.mouvement.motif || 'conflit sur le bon (déjà soldé, annulé ou dépassé)' });
    } catch (err) {
      if (!(err instanceof stockEau.ErreurStock || err instanceof ErreurScan || err instanceof serviceUsine.ErreurService)) console.error('[Scan] sync :', err);
      resultat.erreurs.push({ uuid: op && op.uuid, code: op && op.code, message: err.message });
    }
  }
  return res.json({ success: true, resultats: resultat });
};

// ── GET /api/scan/mes-operations : opérations du jour de la personne connectée ─────
exports.mesOperations = async (req, res) => {
  try {
    const debut = new Date();
    debut.setHours(0, 0, 0, 0);
    const [mouvements, productions] = await Promise.all([
      MouvementStock.findAll({
        where: { id_user: req.scanUser.id, date_operation: { [Op.gte]: debut } },
        include: [{ model: BonEnlevement, as: 'bon', attributes: ['code', 'beneficiaire', 'origine_type'] }],
        order: [['date_operation', 'DESC']],
      }),
      // Production saisie par la personne aujourd'hui (Étape 2, fonctionnalité 7) : pas un mouvement de stock
      StockSachetEntree.findAll({ where: { id_user: req.scanUser.id, createdAt: { [Op.gte]: debut } } }),
    ]);
    // Tournées (Étape 3 F5) : une ligne par départ et par retour de tournée, au lieu d'une ligne par client
    const deTournee = mouvements.filter(m => m.id_tournee);
    const codes = deTournee.length
      ? Object.fromEntries((await Tournee.findAll({ where: { id: [...new Set(deTournee.map(m => m.id_tournee))] }, attributes: ['id', 'code'] })).map(t => [t.id, t.code]))
      : {};
    const groupes = new Map();
    for (const m of deTournee) {
      const cle = `${m.id_tournee}-${m.type}`;
      const g = groupes.get(cle) || { m, quantite: 0, clients: 0, anomalie: false };
      g.quantite += Math.abs(m.quantite);
      g.clients++;
      g.anomalie = g.anomalie || m.anomalie;
      groupes.set(cle, g);
    }
    const lignesTournees = [...groupes.values()].map(({ m, quantite, clients, anomalie }) => {
      const code = codes[m.id_tournee] || '';
      return {
        uuid: `tournee-${m.id_tournee}-${m.type}`,
        type: m.type === 'enlevement' ? 'depart_tournee' : 'retour_tournee',
        quantite, date_operation: m.date_operation, recu_le: m.createdAt, anomalie,
        motif: `${clients} client(s)`,
        bon: null,
        tournee: code ? { code, code_affiche: stockEau.formaterCode(code) } : null,
      };
    });

    const operations = [
      ...lignesTournees,
      ...mouvements.filter(m => !m.id_tournee).map(m => ({
        uuid: m.uuid, type: m.type, quantite: Math.abs(m.quantite), date_operation: m.date_operation, recu_le: m.createdAt,
        anomalie: m.anomalie, motif: m.motif,
        bon: m.bon ? { code: m.bon.code, code_affiche: stockEau.formaterCode(m.bon.code), beneficiaire: m.bon.beneficiaire } : null,
      })),
      ...productions.map(p => ({
        uuid: p.uuid || `production-${p.id}`, type: 'production', quantite: p.quantite, date_operation: p.createdAt, recu_le: p.createdAt,
        anomalie: false, motif: p.observation, bon: null,
      })),
    ].sort((a, b) => new Date(b.date_operation) - new Date(a.date_operation));
    return res.json({ success: true, data: operations });
  } catch (err) {
    return repondreErreur(res, err, 'mesOperations');
  }
};

// Pour les tests
exports._interne = { heureOperation, marquerAnomalie, estUuid, ErreurScan, repondreErreur };
