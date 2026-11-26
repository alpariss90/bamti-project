// Page « Revendeurs du jour » (Étape 1 bis, fonctionnalité 3) : tous les revendeurs et l'avancement de leur journée ;
// validation des demandes (admin, gestionnaire), demande de secours et chargement (gestionnaire, magasinier).
// Règles : services/journeeRevendeur.js. Droits : journees_revendeur.* (config/permissions.js).
const { Op } = require('sequelize');
const db = require('../models');
const jr = require('../services/journeeRevendeur');
const caisse = require('../services/caisse');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');
const { peut } = require('../middleware/autorise');

const { sequelize, User, BonEnlevement, ChargementRevendeur, JourneeRevendeur, CaisseJournee, CaisseRemise, CaisseRemiseLigne } = db;

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);
const nomComplet = u => [u.nom, u.prenom].filter(Boolean).join(' ');

// Retour sur la page (ou sur l'écran Retrait si l'action vient de là)
function retourPage(req, res, msg, type) {
  req.flash('message', { text: msg, type });
  if (req.body && req.body.retour === 'retrait' && req.body.code) {
    return res.redirect(`/retrait/index?code=${encodeURIComponent(stockEau.normaliserCode(req.body.code))}`);
  }
  return res.redirect('/journees-revendeur/index');
}

// Erreurs de règle (affichées telles quelles) ou erreur technique
function erreur(req, res, err, contexte) {
  if (err instanceof jr.ErreurJournee || err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger');
  console.error(`[Revendeurs du jour] ${contexte} :`, err);
  return retourPage(req, res, 'Erreur lors de l’enregistrement. Rien n’a été modifié.', 'danger');
}

// Une ligne par revendeur actif : sa journée, son chargement en cours (ou la dernière demande annulée), ses chiffres
async function lignesDuJour(date) {
  const revendeurs = await User.findAll({
    where: { profil: 'revendeur', isActive: true },
    attributes: ['id', 'nom'],
    order: [['nom', 'ASC']],
  });
  const lignes = [];
  for (const r of revendeurs) {
    const e = await jr.etat(r.id, date);
    const tous = e.journee ? await ChargementRevendeur.findAll({ where: { id_journee: e.journee.id }, order: [['id', 'DESC']] }) : [];
    const chargement = tous.find(c => c.statut !== 'annulee') || null;
    const annule = !chargement ? tous.find(c => c.statut === 'annulee') || null : null;
    lignes.push({ revendeur: r, nom: nomComplet(r), etat: e, chargement, annule });
  }

  // Numéros des bons (un seul appel)
  const idsBons = lignes.map(l => l.chargement && l.chargement.id_bon).filter(Boolean);
  const bons = idsBons.length
    ? await BonEnlevement.findAll({ where: { id: { [Op.in]: idsBons } }, attributes: ['id', 'code'], raw: true })
    : [];
  const codeDe = Object.fromEntries(bons.map(b => [b.id, b.code]));
  for (const l of lignes) l.codeBon = l.chargement && l.chargement.id_bon ? codeDe[l.chargement.id_bon] : null;
  return lignes;
}

// ── GET /journees-revendeur/index[?date=AAAA-MM-JJ][&code=numéro de bon scanné] ───────────
exports.index = async (req, res) => {
  const jour = aujourdhui();
  const date = estDate(req.query.date) ? req.query.date : jour;
  try {
    const lignes = await lignesDuJour(date);

    // Numéro de bon scanné ou saisi : on montre le chargement à confirmer (sans modifier les quantités)
    let aCharger = null;
    let erreurCode = null;
    const saisie = String(req.query.code || '').trim();
    if (saisie) {
      const bon = await stockEau.trouverBon(saisie);
      const ligne = bon && bon.origine_type === 'revendeur' ? lignes.find(l => l.chargement && l.chargement.id === bon.origine_id) : null;
      if (!ligne) erreurCode = 'Bon de revendeur introuvable pour aujourd’hui. Vérifiez le numéro.';
      else if (ligne.chargement.statut === 'chargee') erreurCode = `Le chargement de ${ligne.nom} a déjà été fait.`;
      else if (ligne.chargement.statut !== 'validee') erreurCode = `La demande de ${ligne.nom} n’a pas encore été validée.`;
      else aCharger = ligne;
    }

    res.render('journees_revendeur/index', {
      pageTitle: 'Revendeurs du jour',
      date,
      estAujourdhui: date === jour,
      lignes,
      saisie,
      aCharger,
      erreurCode,
      droits: {
        valider: peut(req, 'journees_revendeur.valider'),
        charger: peut(req, 'journees_revendeur.charger'),
        demande: peut(req, 'journees_revendeur.demande'),
        retour: peut(req, 'journees_revendeur.retour'),
        secours: peut(req, 'journees_revendeur.secours'),
      },
      // Journées d'autres jours restées ouvertes alors que le revendeur a chargé (clôture oubliée ou impossible)
      journeesOubliees: await JourneeRevendeur.findAll({
        where: { statut: 'ouverte', date_journee: { [Op.lt]: jour } },
        include: [
          { model: User, as: 'revendeur', attributes: ['nom'] },
          { model: ChargementRevendeur, as: 'chargements', where: { statut: 'chargee' }, attributes: ['id'] },
        ],
        order: [['date_journee', 'ASC']],
      }),
      // Journées clôturées d'autres jours dont le retour n'est pas encore fait (bandeau « Retours en attente »)
      retoursEnAttente: await JourneeRevendeur.findAll({
        where: { statut: 'cloturee', date_journee: { [Op.ne]: date } },
        include: [{ model: User, as: 'revendeur', attributes: ['nom'] }],
        order: [['date_journee', 'ASC']],
      }),
      formaterCode: stockEau.formaterCode,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs du jour] index :', err);
    req.flash('message', { text: 'Erreur lors du chargement des revendeurs du jour.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── POST /journees-revendeur/valider/:id : quantite, bonus (admin, gestionnaire) ─────────
exports.valider = async (req, res) => {
  try {
    const c = await jr.valider({ id_chargement: req.params.id, quantite: req.body.quantite, bonus: req.body.bonus, id_user: req.session.user.id });
    return retourPage(req, res, `Demande validée : ${fmt(c.quantite)} sachets + ${fmt(c.bonus)} de bonus. Le revendeur peut passer au magasin.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'valider');
  }
};

// ── POST /journees-revendeur/modifier/:id : quantite, bonus (admin, gestionnaire, avant chargement) ──
exports.modifier = async (req, res) => {
  try {
    const c = await jr.modifier({ id_chargement: req.params.id, quantite: req.body.quantite, bonus: req.body.bonus, id_user: req.session.user.id });
    return retourPage(req, res, `Chargement modifié : ${fmt(c.quantite)} sachets + ${fmt(c.bonus)} de bonus.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'modifier');
  }
};

// ── POST /journees-revendeur/annuler/:id : motif (admin, gestionnaire, avant chargement) ────
exports.annuler = async (req, res) => {
  try {
    await jr.annuler({ id_chargement: req.params.id, id_user: req.session.user.id, motif: req.body.motif });
    return retourPage(req, res, 'Demande annulée.', 'warning');
  } catch (err) {
    return erreur(req, res, err, 'annuler');
  }
};

// ── POST /journees-revendeur/demande : id_revendeur, quantite (gestionnaire, magasinier : secours) ──
exports.demande = async (req, res) => {
  try {
    await jr.demander({ id_revendeur: req.body.id_revendeur, quantite: req.body.quantite, source: 'web', id_user: req.session.user.id });
    return retourPage(req, res, `Demande de ${fmt(Number(req.body.quantite))} sachets enregistrée : elle attend la validation du gestionnaire ou de l’admin.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'demande');
  }
};

// ── POST /journees-revendeur/charger : id_chargement ou code (gestionnaire, magasinier) ───────
exports.charger = async (req, res) => {
  try {
    const c = await jr.charger({
      id_chargement: Number(req.body.id_chargement) || null,
      code: req.body.code,
      id_user: req.session.user.id,
    });
    const journee = await JourneeRevendeur.findByPk(c.id_journee, { include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] });
    const qui = journee && journee.revendeur ? journee.revendeur.nom : 'le revendeur';
    return retourPage(req, res, `Chargement validé pour ${qui} : ${fmt(c.quantite + c.bonus)} sachets (${fmt(c.quantite)} + ${fmt(c.bonus)} de bonus). Ses ventes sont ouvertes.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'charger');
  }
};

// ── Retour du soir (gestionnaire, magasinier) ────────────────────────────────────

const dateFR = d => String(d).slice(0, 10).split('-').reverse().join('/');

// Dernière remise d'argent de la journée (information sur l'écran du retour)
async function remiseDeLaJournee(journee) {
  if (!journee.id_caisse_journee) return null;
  const ligne = await CaisseRemiseLigne.findOne({
    where: { id_journee: journee.id_caisse_journee },
    include: [{ model: CaisseRemise, as: 'remise', include: [{ model: User, as: 'destinataire', attributes: ['nom'] }] }],
    order: [['id', 'DESC']],
  });
  return ligne ? { statut: ligne.remise.statut, destinataire: ligne.remise.destinataire ? ligne.remise.destinataire.nom : '', montant: ligne.montant_remis } : null;
}

// ── GET /journees-revendeur/retour/:id : écran du retour d'une journée clôturée ──────
exports.retourForm = async (req, res) => {
  try {
    const journee = await JourneeRevendeur.findByPk(Number(req.params.id) || 0, { include: [{ model: User, as: 'revendeur', attributes: ['id', 'nom'] }] });
    if (!journee) return retourPage(req, res, 'Journée introuvable.', 'danger');
    if (journee.statut === 'ouverte') return retourPage(req, res, 'Le revendeur n’a pas encore clôturé sa journée : le retour n’est pas encore possible.', 'warning');
    if (journee.statut === 'controlee') return retourPage(req, res, 'Le retour de cette journée a déjà été enregistré.', 'warning');

    const e = await jr.etat(journee.id_user, journee.date_journee);
    const caisseJournee = journee.id_caisse_journee ? await CaisseJournee.findByPk(journee.id_caisse_journee) : null;
    res.render('journees_revendeur/retour', {
      pageTitle: 'Retour du soir',
      journee,
      nom: journee.revendeur ? journee.revendeur.nom : '',
      dateJournee: dateFR(journee.date_journee),
      charge: e.charge,
      bonus: e.bonus,
      vendu: e.vendu,
      doitRamener: Math.max(e.charge - e.vendu, 0),
      encaisse: caisseJournee ? Number(caisseJournee.montant_encaisse) : 0,
      remise: await remiseDeLaJournee(journee),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs du jour] retourForm :', err);
    return retourPage(req, res, 'Erreur lors du chargement du retour.', 'danger');
  }
};

// ── POST /journees-revendeur/retour/:id : ramene, bonus_ramene, bonus (correct|manque), manque_bonus, commentaire ──
exports.retour = async (req, res) => {
  try {
    const r = await jr.enregistrerRetour({
      id_journee: req.params.id,
      ramene: req.body.ramene,
      bonus_ramene: req.body.bonus_ramene,
      bonus_correct: req.body.bonus === 'correct',
      manque_bonus: req.body.manque_bonus,
      commentaire: req.body.commentaire,
      id_user: req.session.user.id,
    });
    const morceaux = [`Retour enregistré : ${fmt(r.ramene)} sachets + ${fmt(r.bonus_ramene)} de bonus remis en stock.`];
    if (r.dette > 0) morceaux.push(`Dette du revendeur : ${fmt(r.dette)} sachet(s).`);
    if (r.anomalie) morceaux.push(`Anomalie à vérifier : ${fmt(r.surplus)} sachet(s) de plus que prévu.`);
    return retourPage(req, res, morceaux.join(' '), r.dette > 0 || r.anomalie ? 'warning' : 'success');
  } catch (err) {
    if (err instanceof jr.ErreurJournee || err instanceof stockEau.ErreurStock) {
      req.flash('message', { text: err.message, type: 'danger' });
      return res.redirect(`/journees-revendeur/retour/${Number(req.params.id) || 0}`);
    }
    return erreur(req, res, err, 'retour');
  }
};

// ── Clôture de secours (admin, gestionnaire) : le revendeur n'a aucun téléphone ──────

// Heure du dernier envoi du téléphone pour cette journée (jusqu'où les ventes sont connues)
async function dernierEnvoi(idRevendeur, date) {
  const [ligne] = await sequelize.query(
    `SELECT GREATEST(
        COALESCE((SELECT MAX(v.createdAt) FROM ventes_tmp v WHERE v.user = :id AND v.date_vente = :date), '1970-01-01'),
        COALESCE((SELECT MAX(p.createdAt) FROM paiements_tmp p JOIN ventes_tmp v ON v.id = p.id_vente
                   WHERE v.user = :id AND p.date = :date), '1970-01-01')) AS dernier`,
    { replacements: { id: idRevendeur, date }, type: sequelize.QueryTypes.SELECT }
  );
  const d = ligne && ligne.dernier ? new Date(ligne.dernier) : null;
  return d && d.getFullYear() > 1970 ? d : null;
}

// ── GET /journees-revendeur/secours/:id ─────────────────────────────────────────
exports.secoursForm = async (req, res) => {
  try {
    const journee = await JourneeRevendeur.findByPk(Number(req.params.id) || 0, { include: [{ model: User, as: 'revendeur' }] });
    if (!journee) return retourPage(req, res, 'Journée introuvable.', 'danger');
    if (journee.statut !== 'ouverte') return retourPage(req, res, 'Cette journée est déjà clôturée.', 'warning');
    const e = await jr.etat(journee.id_user, journee.date_journee);
    if (!e.estCharge) return retourPage(req, res, 'Cette journée n’a pas de chargement fait : annulez plutôt la demande.', 'warning');

    const destinataires = await caisse.destinatairesPossibles(journee.revendeur);
    res.render('journees_revendeur/secours', {
      pageTitle: 'Clôture de secours',
      journee,
      nom: journee.revendeur.nom,
      dateJournee: dateFR(journee.date_journee),
      charge: e.charge,
      bonus: e.bonus,
      vendu: e.vendu,
      encaisse: await jr.encaisseDuJour(journee.id_user, journee.date_journee),
      dernierEnvoi: await dernierEnvoi(journee.id_user, journee.date_journee),
      destinataires,
      moi: req.session.user.id,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Revendeurs du jour] secoursForm :', err);
    return retourPage(req, res, 'Erreur lors du chargement de la clôture de secours.', 'danger');
  }
};

// ── POST /journees-revendeur/secours/:id : motif, id_destinataire, montant, commentaire ──
// Si l'on se choisit soi-même comme destinataire, la remise est acceptée tout de suite (on a l'argent en main).
exports.secours = async (req, res) => {
  const id = Number(req.params.id) || 0;
  try {
    const journee = await JourneeRevendeur.findByPk(id, { include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] });
    if (!journee) return retourPage(req, res, 'Journée introuvable.', 'danger');
    const moi = req.session.user;
    const r = await sequelize.transaction(async t => {
      const resultat = await jr.cloturer({
        id_revendeur: journee.id_user,
        date: journee.date_journee,
        id_destinataire: req.body.id_destinataire,
        montant: req.body.montant,
        commentaire: req.body.commentaire,
        par: 'gestionnaire',
        id_user: moi.id,
        commentaire_cloture: req.body.motif,
      }, t);
      if (resultat.remise && resultat.remise.id_destinataire === moi.id) {
        await caisse.accepter({ user: moi, idRemise: resultat.remise.id, transaction: t });
      }
      return resultat;
    });
    const qui = journee.revendeur ? journee.revendeur.nom : 'le revendeur';
    let texte = `Clôture de secours faite pour ${qui} (journée du ${dateFR(journee.date_journee)}).`;
    if (!r.remise) texte += ' Rien à remettre.';
    else if (r.remise.id_destinataire === moi.id) texte += ` Argent reçu par vous : ${fmt(Number(req.body.montant))} F.`;
    else texte += ' La remise d’argent attend la réception par le destinataire.';
    return retourPage(req, res, `${texte} Le retour du soir peut maintenant être fait.`, 'success');
  } catch (err) {
    if (err instanceof jr.ErreurJournee || err instanceof caisse.ErreurCaisse || err instanceof stockEau.ErreurStock) {
      req.flash('message', { text: err.message, type: 'danger' });
      return res.redirect(`/journees-revendeur/secours/${id}`);
    }
    return erreur(req, res, err, 'secours');
  }
};
