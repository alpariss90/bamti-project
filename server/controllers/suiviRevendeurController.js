// Suivi des revendeurs (Étape 1 bis, fonctionnalité 9) : journées (chiffres, remise, retour), dettes en sachets,
// vérifications par l'admin (anomalies de retour, clôtures de secours ; Étape 2 F9 : anomalies de l'application
// « BAMTI Usine » — opérations faites hors ligne acceptées mais en conflit, ou reçues plus de 24 h après le scan).
// Le remboursement des dettes est en suspens (à décider avec le patron) : on les enregistre et on les affiche.
const { Op, QueryTypes } = require('sequelize');
const db = require('../models');
const jr = require('../services/journeeRevendeur');
const { aujourdhui, ajouterJours } = require('../services/rapport/periode');

const { sequelize, User, JourneeRevendeur, ChargementRevendeur, RetourRevendeur, CaisseJournee, CaisseRemise, CaisseRemiseLigne, MouvementStock, BonEnlevement } = db;
const stockEau = require('../services/stockEau');

// Anomalies de l'application : seulement les opérations venues du téléphone (les retours du soir des revendeurs
// ont leur propre partie). Non vérifiée après 48 h : « En retard » (décision du 2026-11-26).
const DELAI_VERIFICATION_MS = 48 * 3600 * 1000;
const anomaliesApplication = verifiees => ({
  anomalie: true, source: 'mobile', anomalie_verifiee_par: verifiees ? { [Op.ne]: null } : null,
});
const inclureBon = [
  { model: BonEnlevement, as: 'bon', attributes: ['id', 'code', 'origine_type', 'origine_id', 'beneficiaire', 'quantite_due', 'quantite_enlevee', 'statut'] },
  { model: User, as: 'auteur', attributes: ['nom', 'login'] },
];

// Autres retraits des mêmes bons (comprendre un doublon) : { id_bon: [mouvements] }
async function retraitsDesBons(operations) {
  const ids = [...new Set(operations.map(o => o.id_bon).filter(Boolean))];
  if (!ids.length) return {};
  const retraits = await MouvementStock.findAll({
    where: { id_bon: { [Op.in]: ids }, type: 'enlevement' },
    include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
    order: [['date_operation', 'ASC']],
  });
  const parBon = {};
  for (const r of retraits) (parBon[r.id_bon] = parBon[r.id_bon] || []).push(r);
  return parBon;
}

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

// Période des filtres (par défaut : les 7 derniers jours pour le suivi, 90 pour les dettes)
function periode(req, jours) {
  const au = estDate(req.query.au) ? req.query.au : aujourdhui();
  const du = estDate(req.query.du) ? req.query.du : ajouterJours(au, -jours);
  return { du, au };
}

const revendeursActifs = () => User.findAll({ where: { profil: 'revendeur' }, attributes: ['id', 'nom', 'isActive'], order: [['nom', 'ASC']] });

// Noms des utilisateurs : { id: nom }
async function nomsUtilisateurs(ids) {
  const uniques = [...new Set(ids.filter(Boolean))];
  if (!uniques.length) return {};
  const users = await User.findAll({ where: { id: { [Op.in]: uniques } }, attributes: ['id', 'nom'], raw: true });
  return Object.fromEntries(users.map(u => [u.id, u.nom]));
}

// Dernière remise d'argent d'une journée de caisse : { statut, destinataire, montant }
async function remiseDe(idCaisseJournee) {
  if (!idCaisseJournee) return null;
  const ligne = await CaisseRemiseLigne.findOne({
    where: { id_journee: idCaisseJournee },
    include: [{ model: CaisseRemise, as: 'remise', include: [{ model: User, as: 'destinataire', attributes: ['nom'] }] }],
    order: [['id', 'DESC']],
  });
  return ligne ? { statut: ligne.remise.statut, destinataire: ligne.remise.destinataire ? ligne.remise.destinataire.nom : '', montant: Number(ligne.montant_remis) } : null;
}

// ── Lignes du suivi : une par journée revendeur de la période ──────────────────────
async function lignesSuivi({ du, au, idRevendeur }) {
  const where = { date_journee: { [Op.between]: [du, au] } };
  if (idRevendeur) where.id_user = idRevendeur;
  const journees = await JourneeRevendeur.findAll({
    where,
    include: [
      { model: User, as: 'revendeur', attributes: ['id', 'nom'] },
      { model: ChargementRevendeur, as: 'chargements' },
      { model: RetourRevendeur, as: 'retour' },
    ],
    order: [['date_journee', 'DESC'], ['id', 'DESC']],
  });
  const noms = await nomsUtilisateurs(journees.map(j => j.id_user_cloture));

  const lignes = [];
  for (const j of journees) {
    const charges = j.chargements.filter(c => c.statut === 'chargee');
    const caisseJournee = j.id_caisse_journee ? await CaisseJournee.findByPk(j.id_caisse_journee) : null;
    lignes.push({
      journee: j,
      nom: j.revendeur ? j.revendeur.nom : `#${j.id_user}`,
      charge: charges.reduce((s, c) => s + c.quantite, 0),
      bonus: charges.reduce((s, c) => s + c.bonus, 0),
      vendu: await jr.vendu(j.id_user, j.date_journee),
      encaisse: caisseJournee ? Number(caisseJournee.montant_encaisse) : await jr.encaisseDuJour(j.id_user, j.date_journee),
      remise: await remiseDe(j.id_caisse_journee),
      retour: j.retour,
      cloturePar: j.cloture_par === 'gestionnaire' ? (noms[j.id_user_cloture] || '?') : null,
    });
  }
  return lignes;
}

// ── GET /revendeurs/dettes[?du&au] : total des dettes par revendeur ────────────────
exports.dettes = async (req, res) => {
  const { du, au } = periode(req, 90);
  try {
    const parRevendeur = await sequelize.query(
      `SELECT j.id_user, u.nom, SUM(r.dette) AS total, COUNT(*) AS nb_jours, MAX(j.date_journee) AS derniere,
              SUM(r.manque_sachets) AS manque_sachets, SUM(r.manque_bonus) AS manque_bonus
         FROM retours_revendeur r
         JOIN journees_revendeur j ON j.id = r.id_journee
         JOIN users u ON u.id = j.id_user
        WHERE r.dette > 0 AND j.date_journee BETWEEN :du AND :au
        GROUP BY j.id_user, u.nom
        ORDER BY total DESC, u.nom ASC`,
      { replacements: { du, au }, type: QueryTypes.SELECT }
    );
    const lignes = parRevendeur.map(l => ({
      id_user: l.id_user, nom: l.nom, total: Number(l.total) || 0, nb_jours: Number(l.nb_jours) || 0,
      derniere: String(l.derniere).slice(0, 10), manque_sachets: Number(l.manque_sachets) || 0, manque_bonus: Number(l.manque_bonus) || 0,
    }));
    res.render('revendeurs/dettes', {
      pageTitle: 'Dettes revendeurs',
      du, au, lignes,
      total: lignes.reduce((s, l) => s + l.total, 0),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs] dettes :', err);
    req.flash('message', { text: 'Erreur lors du chargement des dettes.', type: 'danger' });
    return res.redirect('/revendeurs/index');
  }
};

// ── GET /revendeurs/dettes/:id[?du&au] : détail par jour pour un revendeur ─────────
exports.dettesRevendeur = async (req, res) => {
  const { du, au } = periode(req, 90);
  try {
    const revendeur = await User.findByPk(Number(req.params.id) || 0, { attributes: ['id', 'nom', 'profil'] });
    if (!revendeur || revendeur.profil !== 'revendeur') {
      req.flash('message', { text: 'Revendeur introuvable.', type: 'danger' });
      return res.redirect('/revendeurs/dettes');
    }
    const retours = await RetourRevendeur.findAll({
      where: { dette: { [Op.gt]: 0 } },
      include: [{ model: JourneeRevendeur, as: 'journee', where: { id_user: revendeur.id, date_journee: { [Op.between]: [du, au] } } }],
      order: [[{ model: JourneeRevendeur, as: 'journee' }, 'date_journee', 'DESC']],
    });
    const noms = await nomsUtilisateurs(retours.map(r => r.id_user));
    res.render('revendeurs/dettes_detail', {
      pageTitle: `Dettes — ${revendeur.nom}`,
      revendeur, du, au, retours, noms,
      total: retours.reduce((s, r) => s + r.dette, 0),
      message: null,
    });
  } catch (err) {
    console.error('[Revendeurs] dettesRevendeur :', err);
    req.flash('message', { text: 'Erreur lors du chargement du détail.', type: 'danger' });
    return res.redirect('/revendeurs/dettes');
  }
};

// ── GET /revendeurs/verifier : anomalies de retour et clôtures de secours (admin) ──
exports.aVerifier = async (req, res) => {
  try {
    const inclureJournee = [{ model: JourneeRevendeur, as: 'journee', include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] }];
    const [anomalies, secours, anomaliesVues, secoursVus, operations, operationsVues] = await Promise.all([
      RetourRevendeur.findAll({ where: { anomalie: true, anomalie_verifiee_par: null }, include: inclureJournee, order: [['createdAt', 'ASC']] }),
      JourneeRevendeur.findAll({ where: { cloture_par: 'gestionnaire', secours_verifie_par: null }, include: [{ model: User, as: 'revendeur', attributes: ['nom'] }], order: [['date_cloture', 'ASC']] }),
      RetourRevendeur.findAll({ where: { anomalie: true, anomalie_verifiee_par: { [Op.ne]: null } }, include: inclureJournee, order: [['anomalie_verifiee_le', 'DESC']], limit: 20 }),
      JourneeRevendeur.findAll({ where: { cloture_par: 'gestionnaire', secours_verifie_par: { [Op.ne]: null } }, include: [{ model: User, as: 'revendeur', attributes: ['nom'] }], order: [['secours_verifie_le', 'DESC']], limit: 20 }),
      MouvementStock.findAll({ where: anomaliesApplication(false), include: inclureBon, order: [['createdAt', 'ASC']] }),
      MouvementStock.findAll({ where: anomaliesApplication(true), include: inclureBon, order: [['anomalie_verifiee_le', 'DESC']], limit: 20 }),
    ]);
    // Commandes livrées par un revendeur après leur libération (commandes livrées par les revendeurs, F2)
    const commandesRevendeur = require('../services/commandesRevendeur');
    const [livraisons, livraisonsVues] = await Promise.all([commandesRevendeur.livraisonsAVerifier(false), commandesRevendeur.livraisonsAVerifier(true)]);
    // Envois de l'application revendeur forcés par le gestionnaire (correction G1, F2)
    const envois = require('../services/envoisRefuses');
    const [envoisForces, envoisForcesVus] = await Promise.all([envois.forcesAVerifier(false), envois.forcesAVerifier(true)]);
    const retraits = await retraitsDesBons(operations);
    const maintenant = Date.now();
    const enRetard = Object.fromEntries(operations.map(o => [o.id, maintenant - new Date(o.createdAt).getTime() > DELAI_VERIFICATION_MS]));
    const noms = await nomsUtilisateurs([
      ...anomalies.map(a => a.id_user), ...anomaliesVues.map(a => a.anomalie_verifiee_par),
      ...secours.map(j => j.id_user_cloture), ...secoursVus.map(j => j.secours_verifie_par), ...secoursVus.map(j => j.id_user_cloture),
      ...operationsVues.map(o => o.anomalie_verifiee_par),
      ...livraisonsVues.map(l => l.anomalie_verifiee_par),
      ...envoisForcesVus.map(e => e.verifie_par),
    ]);
    const remises = {};
    for (const j of [...secours, ...secoursVus]) remises[j.id] = await remiseDe(j.id_caisse_journee);
    res.render('revendeurs/verifier', {
      pageTitle: 'À vérifier',
      anomalies, secours, anomaliesVues, secoursVus, noms, remises,
      operations, operationsVues, retraits, enRetard, formaterCode: stockEau.formaterCode,
      livraisons, livraisonsVues, envoisForces, envoisForcesVus, contenuEnvoi: envois.contenuDe,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs] aVerifier :', err);
    req.flash('message', { text: 'Erreur lors du chargement des vérifications.', type: 'danger' });
    return res.redirect('/revendeurs/index');
  }
};

function retourVerifier(req, res, text, type) {
  req.flash('message', { text, type });
  return res.redirect('/revendeurs/verifier');
}

// ── POST /revendeurs/verifier/anomalie/:id : commentaire (obligatoire) ──────────────
exports.verifierAnomalie = async (req, res) => {
  const commentaire = String(req.body.commentaire || '').trim();
  if (!commentaire) return retourVerifier(req, res, 'Indiquez ce que vous avez constaté (commentaire obligatoire).', 'danger');
  const r = await RetourRevendeur.findByPk(Number(req.params.id) || 0);
  if (!r || !r.anomalie) return retourVerifier(req, res, 'Anomalie introuvable.', 'danger');
  if (r.anomalie_verifiee_par) return retourVerifier(req, res, 'Cette anomalie a déjà été vérifiée.', 'warning');
  await r.update({ anomalie_verifiee_par: req.session.user.id, anomalie_verifiee_le: new Date(), anomalie_commentaire: commentaire.slice(0, 500) });
  return retourVerifier(req, res, 'Anomalie marquée comme vérifiée.', 'success');
};

// ── POST /revendeurs/verifier/livraison/:id : commande livrée après sa libération, commentaire (obligatoire) ──
exports.verifierLivraison = async (req, res) => {
  const commentaire = String(req.body.commentaire || '').trim();
  if (!commentaire) return retourVerifier(req, res, 'Écrivez ce que vous avez constaté.', 'danger');
  const l = await db.CommandePrise.findByPk(Number(req.params.id) || 0);
  if (!l || l.action !== 'livree' || !l.anomalie) return retourVerifier(req, res, 'Anomalie introuvable.', 'danger');
  if (l.anomalie_verifiee_par) return retourVerifier(req, res, 'Cette anomalie a déjà été vérifiée.', 'warning');
  await l.update({ anomalie_verifiee_par: req.session.user.id, anomalie_verifiee_le: new Date(), anomalie_commentaire: commentaire.slice(0, 500) });
  return retourVerifier(req, res, 'Livraison vérifiée.', 'success');
};

// ── POST /revendeurs/verifier/operation/:id : anomalie de l'application, commentaire (obligatoire) ──
// Ne corrige rien : le stock est déjà juste (les sachets sont partis) ; une correction passe par les outils existants.
exports.verifierOperation = async (req, res) => {
  const commentaire = String(req.body.commentaire || '').trim();
  if (!commentaire) return retourVerifier(req, res, 'Indiquez ce que vous avez constaté (commentaire obligatoire).', 'danger');
  const m = await MouvementStock.findByPk(Number(req.params.id) || 0);
  if (!m || !m.anomalie || m.source !== 'mobile') return retourVerifier(req, res, 'Anomalie introuvable.', 'danger');
  if (m.anomalie_verifiee_par) return retourVerifier(req, res, 'Cette anomalie a déjà été vérifiée.', 'warning');
  await m.update({ anomalie_verifiee_par: req.session.user.id, anomalie_verifiee_le: new Date(), anomalie_commentaire: commentaire.slice(0, 500) });
  return retourVerifier(req, res, 'Anomalie de l’application marquée comme vérifiée.', 'success');
};

// ── POST /revendeurs/verifier/secours/:id : commentaire (obligatoire) ───────────────
exports.verifierSecours = async (req, res) => {
  const commentaire = String(req.body.commentaire || '').trim();
  if (!commentaire) return retourVerifier(req, res, 'Indiquez ce que vous avez constaté (commentaire obligatoire).', 'danger');
  const j = await JourneeRevendeur.findByPk(Number(req.params.id) || 0);
  if (!j || j.cloture_par !== 'gestionnaire') return retourVerifier(req, res, 'Clôture de secours introuvable.', 'danger');
  if (j.secours_verifie_par) return retourVerifier(req, res, 'Cette clôture de secours a déjà été vérifiée.', 'warning');
  await j.update({ secours_verifie_par: req.session.user.id, secours_verifie_le: new Date(), secours_commentaire: commentaire.slice(0, 500) });
  return retourVerifier(req, res, 'Clôture de secours marquée comme vérifiée.', 'success');
};

module.exports.lignesSuivi = lignesSuivi;
module.exports.revendeursActifs = revendeursActifs;
module.exports.periode = periode;
module.exports.fmt = fmt;

// ── Envois refusés de l'application revendeur (correction G1, fonctionnalité 2) : gestionnaire, admin ──────────
const envoisRefuses = require('../services/envoisRefuses');

function retourEnvois(req, res, text, type) {
  req.flash('message', { text, type });
  return res.redirect('/revendeurs/envois-refuses');
}

// GET /revendeurs/envois-refuses
exports.envoisRefuses = async (req, res) => {
  try {
    const { attente, decides } = await envoisRefuses.pourLaPage();
    res.render('revendeurs/envois_refuses', {
      pageTitle: 'Envois refusés',
      attente, decides,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs] envoisRefuses :', err);
    req.flash('message', { text: 'Erreur lors du chargement des envois refusés.', type: 'danger' });
    return res.redirect('/revendeurs/index');
  }
};

// POST /revendeurs/envois-refuses/:id/forcer
exports.forcerEnvoi = async (req, res) => {
  try {
    await envoisRefuses.forcer({ id: req.params.id, id_user: req.session.user.id });
    return retourEnvois(req, res, 'Envoi accepté (forcé) : il compte dans la journée du revendeur. L’administrateur le vérifiera (« À vérifier »).', 'success');
  } catch (err) {
    if (err instanceof envoisRefuses.ErreurEnvoi) return retourEnvois(req, res, err.message, 'danger');
    console.error('[Revendeurs] forcerEnvoi :', err);
    return retourEnvois(req, res, 'Erreur lors de l’acceptation de l’envoi.', 'danger');
  }
};

// POST /revendeurs/envois-refuses/:id/rejeter : motif
exports.rejeterEnvoi = async (req, res) => {
  try {
    await envoisRefuses.rejeter({ id: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    return retourEnvois(req, res, 'Envoi rejeté : il sera retiré du téléphone du revendeur au prochain envoi.', 'success');
  } catch (err) {
    if (err instanceof envoisRefuses.ErreurEnvoi) return retourEnvois(req, res, err.message, 'danger');
    console.error('[Revendeurs] rejeterEnvoi :', err);
    return retourEnvois(req, res, 'Erreur lors du rejet de l’envoi.', 'danger');
  }
};

// POST /revendeurs/verifier/envoi/:id : envoi forcé vérifié par l'admin (commentaire obligatoire)
exports.verifierEnvoiForce = async (req, res) => {
  try {
    await envoisRefuses.marquerForceVerifie({ id: req.params.id, commentaire: req.body.commentaire, id_user: req.session.user.id });
    return retourVerifier(req, res, 'Envoi forcé vérifié.', 'success');
  } catch (err) {
    if (err instanceof envoisRefuses.ErreurEnvoi) return retourVerifier(req, res, err.message, 'danger');
    console.error('[Revendeurs] verifierEnvoiForce :', err);
    return retourVerifier(req, res, 'Erreur lors de la vérification.', 'danger');
  }
};
