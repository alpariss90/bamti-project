// API mobile — journée du revendeur (Étape 1 bis, fonctionnalité 5) : état du jour, demande, clôture avec remise
// d'argent, annulation / renvoi de la remise. Chaque revendeur ne voit et n'agit que sur SA journée.
// Règles : services/journeeRevendeur.js (journée) et services/caisse.js (argent).
const db = require('../models');
const jr = require('../services/journeeRevendeur');
const caisse = require('../services/caisse');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');
const { idsRedevables } = require('../services/clientsRedevables');

const { sequelize, User, BonEnlevement, ChargementRevendeur, JourneeRevendeur, CaisseJournee, CaisseRemise, CaisseRemiseLigne } = db;

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// Le revendeur connecté (jeton de l'application)
async function revendeurConnecte(req) {
  const u = await User.findByPk(req.apiUser && req.apiUser.id);
  if (!u || u.profil !== 'revendeur' || !u.isActive) return null;
  return u;
}

// Erreurs de règle : 400 avec le message à afficher ; autres : 500
function repondreErreur(res, err, contexte) {
  if (err instanceof jr.ErreurJournee || err instanceof caisse.ErreurCaisse || err instanceof stockEau.ErreurStock) {
    return res.status(400).json({ success: false, message: err.message });
  }
  console.error(`[Mobile journée] ${contexte} :`, err);
  return res.status(500).json({ success: false, message: 'Erreur serveur.' });
}

// Date demandée par l'application (clôture d'une journée oubliée), sinon aujourd'hui
function dateDemandee(valeur) {
  return estDate(valeur) && valeur <= aujourdhui() ? valeur : aujourdhui();
}

// Dernière remise d'argent d'une journée de caisse du revendeur (et la journée de caisse)
async function remiseDuJour(idRevendeur, date) {
  const journeeCaisse = await CaisseJournee.findOne({ where: { id_user: idRevendeur, date } });
  if (!journeeCaisse) return { journeeCaisse: null, remise: null };
  const ligne = await CaisseRemiseLigne.findOne({
    where: { id_journee: journeeCaisse.id },
    include: [{ model: CaisseRemise, as: 'remise', include: [{ model: User, as: 'destinataire', attributes: ['id', 'nom', 'profil'] }] }],
    order: [['id', 'DESC']]
  });
  return { journeeCaisse, remise: ligne ? { ligne, remise: ligne.remise } : null };
}

// État complet du jour, en un seul appel
async function etatDuJour(revendeur, date = aujourdhui()) {
  const e = await jr.etat(revendeur.id, date);
  const chargement = e.journee
    ? await ChargementRevendeur.findOne({ where: { id_journee: e.journee.id }, order: [['id', 'DESC']] })
    : null;

  let bon = null;
  if (chargement && chargement.statut !== 'annulee' && chargement.id_bon) {
    const b = await BonEnlevement.findByPk(chargement.id_bon);
    if (b) bon = { code: b.code, code_affiche: stockEau.formaterCode(b.code), qr_svg: stockEau.qrCodeSVG(b.code) };
  }

  const oubliee = await jr.journeeAnterieureNonCloturee(revendeur.id);
  const { journeeCaisse, remise } = await remiseDuJour(revendeur.id, date);
  const destinataires = await caisse.destinatairesPossibles(revendeur);

  // Nouvelle demande de sachets possible ? (plusieurs chargements par jour, décisions du 2026-12-12)
  // Seulement pour aujourd'hui, journée ouverte, pas de journée précédente à clôturer, puis jr.motifRefusDemande.
  let motifDemande = null;
  if (date !== aujourdhui()) motifDemande = 'Les demandes se font seulement pour aujourd’hui.';
  else if (!e.ouverte) motifDemande = 'Journée clôturée : plus de demande aujourd’hui.';
  else if (oubliee) motifDemande = 'Clôturez d’abord votre journée précédente.';
  else motifDemande = jr.motifRefusDemande(e);

  return {
    date,
    journee: {
      statut: e.journee ? e.journee.statut : 'ouverte',
      cloture_par: e.journee ? e.journee.cloture_par : null,
      date_cloture: e.journee ? e.journee.date_cloture : null,
    },
    chargement: chargement ? {
      statut: chargement.statut, // demandee, validee, chargee, annulee
      quantite_demandee: chargement.quantite_demandee,
      quantite: chargement.quantite,
      bonus: chargement.bonus,
      motif_annulation: chargement.motif_annulation,
    } : null,
    bon,
    // Le chargement ci-dessus est le DERNIER de la journée ; charge et bonus_total = somme des chargements faits
    nb_charges: e.chargements.filter(c => c.statut === 'chargee').length,
    bonus_total: e.bonus,
    nouvelle_demande: { permise: motifDemande === null, motif: motifDemande },
    charge: e.charge,
    vendu: e.vendu,
    reste_a_vendre: e.resteAVendre,
    // Sachets réservés par les commandes prises en charge (déjà déduits du reste à vendre)
    reserve_commandes: e.reserve,
    ventes_ouvertes: e.ouverte && e.estCharge,
    encaisse: await jr.encaisseDuJour(revendeur.id, date),
    journee_a_cloturer: oubliee ? { date: oubliee.date_journee } : null,
    remise: remise ? {
      statut: remise.remise.statut, // en_attente, recue, refusee, annulee
      destinataire: remise.remise.destinataire ? { id: remise.remise.destinataire.id, nom: remise.remise.destinataire.nom } : null,
      montant_attendu: remise.ligne.montant_attendu,
      montant_remis: remise.ligne.montant_remis,
      commentaire_ecart: remise.ligne.commentaire_ecart,
      motif_refus: remise.remise.commentaire_refus || null,
    } : null,
    argent_chez_moi: Boolean(journeeCaisse && journeeCaisse.id_detenteur === revendeur.id),
    destinataires: destinataires.map(d => ({ id: d.id, nom: d.nom, profil: d.profil })),
    // Numéros des clients qui doivent encore de l'argent (sans montant) : pas de vente à crédit pour eux
    // (crédit bloqué pour les redevables, 2026-12-28 ; contrôle fait par l'application)
    clients_redevables: await idsRedevables(),
  };
}

// Enveloppe commune : revendeur connecté, puis action, puis l'état à jour
function action(contexte, travail) {
  return async (req, res) => {
    try {
      const revendeur = await revendeurConnecte(req);
      if (!revendeur) return res.status(403).json({ success: false, message: 'Accès réservé aux revendeurs.' });
      const date = await travail(revendeur, req);
      return res.json({ success: true, data: await etatDuJour(revendeur, date || aujourdhui()) });
    } catch (err) {
      return repondreErreur(res, err, contexte);
    }
  };
}

// Demande du jour encore modifiable par le revendeur
async function demandeDuJour(revendeur) {
  const journee = await JourneeRevendeur.findOne({ where: { id_user: revendeur.id, date_journee: aujourdhui() } });
  const c = journee ? await ChargementRevendeur.findOne({ where: { id_journee: journee.id, statut: 'demandee' } }) : null;
  if (!c) throw new jr.ErreurJournee('Aucune demande en attente de validation aujourd’hui.');
  return c;
}

// ── GET /api/mobile/journee[?date=AAAA-MM-JJ] ──────────────────────────────────
exports.etat = action('etat', async (_r, req) => dateDemandee(req.query.date));

// ── POST /api/mobile/journee/demande : quantite, uuid ──────────────────────────
exports.demander = action('demander', async (revendeur, req) => {
  await jr.demander({ id_revendeur: revendeur.id, quantite: req.body.quantite, uuid: req.body.uuid || null, source: 'mobile' });
});

// ── PUT /api/mobile/journee/demande : quantite (tant que non validée) ──────────
exports.modifierDemande = action('modifierDemande', async (revendeur, req) => {
  const c = await demandeDuJour(revendeur);
  await jr.modifierDemande({ id_chargement: c.id, id_revendeur: revendeur.id, quantite: req.body.quantite });
});

// ── DELETE /api/mobile/journee/demande (tant que non validée) ───────────────────
exports.annulerDemande = action('annulerDemande', async (revendeur) => {
  const c = await demandeDuJour(revendeur);
  await jr.annulerDemande({ id_chargement: c.id, id_revendeur: revendeur.id });
});

// ── POST /api/mobile/journee/cloturer : date?, id_destinataire, montant, commentaire ──
// L'application a d'abord envoyé tout ce qui restait sur le téléphone (/sync).
exports.cloturer = action('cloturer', async (revendeur, req) => {
  const date = dateDemandee(req.body.date);
  await jr.cloturer({
    id_revendeur: revendeur.id,
    date,
    id_destinataire: req.body.id_destinataire,
    montant: req.body.montant,
    commentaire: req.body.commentaire,
    par: 'revendeur',
    id_user: revendeur.id,
  });
  return date;
});

// ── POST /api/mobile/journee/remise/annuler : date? (remise encore en attente) ──
exports.annulerRemise = action('annulerRemise', async (revendeur, req) => {
  const date = dateDemandee(req.body.date);
  const { remise } = await remiseDuJour(revendeur.id, date);
  if (!remise || remise.remise.statut !== 'en_attente') throw new caisse.ErreurCaisse('Aucune remise en attente pour cette journée.');
  await sequelize.transaction(t => caisse.annuler({ user: revendeur, idRemise: remise.remise.id, transaction: t }));
  return date;
});

// ── POST /api/mobile/journee/remise/renvoyer : date?, id_destinataire, montant, commentaire ──
// Après un refus (ou une annulation), l'argent est toujours chez le revendeur : il le remet de nouveau.
exports.renvoyerRemise = action('renvoyerRemise', async (revendeur, req) => {
  const date = dateDemandee(req.body.date);
  const { journeeCaisse } = await remiseDuJour(revendeur.id, date);
  if (!journeeCaisse || journeeCaisse.id_detenteur !== revendeur.id) {
    throw new caisse.ErreurCaisse('Pas d’argent à remettre pour cette journée.');
  }
  await sequelize.transaction(t => caisse.creerRemise({
    expediteur: revendeur,
    idDestinataire: req.body.id_destinataire,
    lignes: [{ id_journee: journeeCaisse.id, montant: req.body.montant, commentaire: req.body.commentaire }],
    transaction: t,
  }));
  return date;
});
