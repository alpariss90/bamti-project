// Page « Services de l'usine » (Services de l'usine, fonctionnalité 2, 2026-12-12) : admin, gestionnaire.
//   - une ligne par personne active du profil usine : pas de service / en service / fin demandée ;
//   - « Ouvrir le service » ; « Confirmer la fermeture » (seulement après « Terminer mon service » sur la tablette) ;
//   - historique des services (période, personne).
// Règles : services/serviceUsine.js. Pas de fermeture directe (décision du 2026-12-12).
const { Op } = require('sequelize');
const db = require('../models');
const serviceUsine = require('../services/serviceUsine');
const { aujourdhui } = require('../services/rapport/periode');
const { rapport } = require('../services/rapportServiceUsine');

const { ServiceUsine, User } = db;

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// Date AAAA-MM-JJ, n jours avant aujourd'hui (Niger)
function joursAvant(n) {
  const d = new Date(`${aujourdhui()}T12:00:00`);
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function retourPage(req, res, text, type) {
  req.flash('message', { text, type });
  return res.redirect('/services-usine/index');
}

function erreur(req, res, err, contexte) {
  if (err instanceof serviceUsine.ErreurService) return retourPage(req, res, err.message, 'danger');
  console.error(`[Services de l'usine] ${contexte} :`, err);
  return retourPage(req, res, 'Erreur lors de l’enregistrement. Rien n’a été modifié.', 'danger');
}

const AVEC_NOMS = [
  { model: User, as: 'personne', attributes: ['id', 'nom'] },
  { model: User, as: 'ouvreur', attributes: ['id', 'nom', 'profil'] },
  { model: User, as: 'fermeur', attributes: ['id', 'nom', 'profil'] },
];

// ── GET /services-usine/index[?du=&au=&personne=] ────────────────────────────
exports.index = async (req, res) => {
  try {
    // Personnes du profil usine (actives) et leur service en cours
    const personnes = await User.findAll({
      where: { profil: 'usine', isActive: true }, attributes: ['id', 'nom'], order: [['nom', 'ASC']],
    });
    const enCours = await ServiceUsine.findAll({
      where: { statut: { [Op.in]: ['ouvert', 'fin_demandee'] } }, include: AVEC_NOMS, order: [['id', 'DESC']],
    });
    const lignes = personnes.map(p => ({ personne: p, service: enCours.find(s => s.id_user === p.id) || null }));
    // Service en cours d'une personne désactivée depuis (ne doit pas disparaître de la page)
    enCours.filter(s => !personnes.some(p => p.id === s.id_user))
      .forEach(s => lignes.push({ personne: s.personne || { id: s.id_user, nom: '?' }, service: s, desactivee: true }));
    // Fins demandées en premier : c'est ce qui attend le gestionnaire
    const ordre = l => (!l.service ? 2 : l.service.statut === 'fin_demandee' ? 0 : 1);
    lignes.sort((a, b) => ordre(a) - ordre(b));

    // Historique : services ouverts entre du et au (7 derniers jours par défaut)
    const au = estDate(req.query.au) ? req.query.au : aujourdhui();
    const du = estDate(req.query.du) ? req.query.du : joursAvant(6);
    const idPersonne = Number(req.query.personne) || null;
    const historique = await ServiceUsine.findAll({
      where: {
        ouvert_le: { [Op.gte]: new Date(`${du}T00:00:00`), [Op.lte]: new Date(`${au}T23:59:59.999`) },
        ...(idPersonne ? { id_user: idPersonne } : {}),
      },
      include: AVEC_NOMS,
      order: [['ouvert_le', 'DESC']],
      limit: 500,
    });

    res.render('services_usine/index', {
      pageTitle: 'Services de l’usine',
      actif: serviceUsine.actif(),
      lignes,
      historique,
      filtres: { du, au, personne: idPersonne },
      personnes,
      maintenant: new Date(),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Services de l\'usine] page :', err);
    req.flash('message', { text: 'Erreur lors du chargement des services de l’usine.', type: 'danger' });
    res.redirect('/');
  }
};

// ── GET /services-usine/rapport/:id : rapport d'un service (fermé ou en cours), page imprimable / PDF ──
exports.rapport = async (req, res) => {
  try {
    const r = await rapport(Number(req.params.id));
    if (!r) return retourPage(req, res, 'Service introuvable.', 'danger');
    return res.render('services_usine/rapport', { ...r, imprimeLe: new Date(), imprimePar: req.session.user.nom });
  } catch (err) {
    console.error('[Services de l’usine] rapport :', err);
    return retourPage(req, res, 'Erreur lors de la préparation du rapport.', 'danger');
  }
};

// ── POST /services-usine/ouvrir { id_user } ──────────────────────────────────
exports.ouvrir = async (req, res) => {
  try {
    const s = await serviceUsine.ouvrir({ id_user: Number(req.body.id_user), par: req.session.user.id });
    const p = await User.findByPk(s.id_user, { attributes: ['nom'] });
    return retourPage(req, res, `Service de ${p.nom} ouvert.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'ouverture');
  }
};

// ── POST /services-usine/confirmer/:id { commentaire } ───────────────────────
exports.confirmer = async (req, res) => {
  try {
    const s = await serviceUsine.confirmer({
      id_service: Number(req.params.id), par: req.session.user.id, commentaire: req.body.commentaire,
    });
    const p = await User.findByPk(s.id_user, { attributes: ['nom'] });
    return retourPage(req, res, `Service de ${p.nom} fermé.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'confirmation');
  }
};
