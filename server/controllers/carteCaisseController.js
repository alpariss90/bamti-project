// Lire une carte à la caisse (Étape 4, fonctionnalité 2) : champ de scan (lecteur AQ-2210 en QWERTY : « &é"'… »
// convertis en chiffres ; saisie à la main acceptée), puis fiche de la carte : client (solde, 5 dernières opérations)
// ou famille (plafonds, pris, exceptions, reste par période, « Peut prendre N » ou « Bloqué »). Pas de recherche par
// nom : sans carte, on ne sert pas. Droit « cartes.lire » (caissier, gestionnaire, admin). Décisions du 2026-11-27.
const db = require('../models');
const cartes = require('../services/cartes');
const comptes = require('../services/carteComptes');
const stockEau = require('../services/stockEau');
const operations = require('../services/carteOperations');
const { peut } = require('../middleware/autorise');
const { ID_CLIENT_ANONYME } = require('../config/constantes');
const { SEUIL_BONUS } = require('../services/bonus');

const { Carte, Client, MembreFamille, CarteMouvement, User, BonEnlevement } = db;

const dateFR = d => new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Africa/Niamey' });
const LIBELLE = {
  chargement: 'Chargement', retrait: 'Retrait', dotation: 'Dotation', exception: 'Exception de l’admin',
  transfert_sortant: 'Transfert vers la nouvelle carte', transfert_entrant: 'Reprise du solde (carte remplacée)', annulation: 'Annulation',
};

// Lecture d'un numéro : { carte } ou { erreur }
async function lireNumero(saisie) {
  const numero = stockEau.normaliserCode(saisie);
  if (numero.length !== 12) return { erreur: 'Le numéro d’une carte a 12 chiffres : scannez la carte ou retapez le numéro.' };
  if (!cartes.numeroValide(numero)) return { erreur: 'Numéro incorrect : vérifiez les chiffres (le dernier chiffre de contrôle ne correspond pas).' };
  const carte = await Carte.findOne({
    where: { numero },
    include: [
      { model: Client, as: 'client', attributes: ['id', 'nom', 'prenom', 'telephone'] },
      { model: MembreFamille, as: 'membre' },
    ],
  });
  if (!carte) return { erreur: 'Carte inconnue : ce numéro ne correspond à aucune carte.' };
  if (!carte.actif) {
    const quand = carte.date_desactivation ? ` le ${dateFR(carte.date_desactivation)}` : '';
    const pourquoi = carte.motif_desactivation ? ` (${carte.motif_desactivation})` : '';
    return {
      erreur: carte.remplacee_par
        ? `Cette carte a été remplacée${quand}${pourquoi} : utilisez la nouvelle carte.`
        : `Cette carte est désactivée${quand}${pourquoi}.`,
    };
  }
  if (carte.type === 'famille' && (!carte.membre || !carte.membre.actif)) {
    return { erreur: 'Ce membre de la famille est désactivé : la carte ne peut pas servir.' };
  }
  return { carte };
}

// ── GET /caisse-cartes/lire?numero=… ─────────────────────────────────────────────
exports.lire = async (req, res) => {
  const saisie = String(req.query.numero || '').trim();
  // Numéro lu (symboles du lecteur déjà convertis), montré en cas d'erreur pour vérifier
  const numeroLu = saisie ? stockEau.normaliserCode(saisie) : '';
  const vars = {
    pageTitle: 'Lire une carte', message: req.flash('message')[0] || null, raison: null, numeroLu, saisie,
    bonsFamille: [], peutDoter: false, peutAnnuler: false, peutException: false, exceptions: [], plafondMax: 0,
    anonyme: false, peutCharger: false, dernierPrix: null, peutRetirer: false, bonsClient: [], seuilBonus: SEUIL_BONUS,
    peutAnnulerChargement: false, annulees: new Set(),
    formaterCode: stockEau.formaterCode,
    bonsActifs: require('../config/stock').bonsActifs, messageBonsInactifs: operations.MESSAGE_BONS_INACTIFS, carte: null, erreur: null, titulaire: null, operations: [], dispo: null, LIBELLE };
  try {
    if (saisie) {
      const { carte, erreur } = await lireNumero(saisie);
      if (erreur) {
        vars.erreur = erreur;
      } else {
        vars.carte = carte;
        if (carte.type === 'client') {
          const c = carte.client;
          vars.titulaire = { nom: c ? `${c.nom} ${c.prenom || ''}`.trim() : '-', telephone: c ? c.telephone : null };
          // Étape 4 F7 : chargement (pas sur la carte d'« Anonyme »), prix prérempli avec le dernier chargement
          vars.anonyme = carte.id_client === ID_CLIENT_ANONYME;
          vars.peutCharger = peut(req, 'cartes.charger');
          vars.dernierPrix = await operations.dernierPrixChargement(carte.id_client);
          // Étape 4 F8 : retrait (bon imprimé) et derniers bons de la carte
          vars.peutRetirer = peut(req, 'cartes.retirer');
          vars.peutAnnuler = peut(req, 'cartes.annuler');
          vars.bonsClient = await operations.derniersBonsClient(carte.id);
          // Étape 4 F9 : relevé ; annuler un chargement (admin) — lignes déjà annulées
          vars.peutAnnulerChargement = peut(req, 'cartes.annuler_chargement');
          vars.operations = await CarteMouvement.findAll({
            where: { id_carte: carte.id },
            include: [{ model: User, as: 'auteur', attributes: ['nom', 'login'] }],
            order: [['date_operation', 'DESC'], ['id', 'DESC']],
            limit: 5,
          });
          // Après les opérations (sinon la liste est vide et le badge « annulé » ne s'affiche jamais)
          vars.annulees = new Set(vars.operations.length ? (await CarteMouvement.findAll({
            where: { id_mouvement_annule: vars.operations.map(o => o.id) }, attributes: ['id_mouvement_annule'],
          })).map(a => a.id_mouvement_annule) : []);
        } else {
          const m = carte.membre;
          vars.titulaire = { nom: `${m.nom} ${m.prenom || ''}`.trim(), telephone: m.telephone };
          vars.dispo = await comptes.disponibleFamille(m.id);
          vars.raison = vars.dispo.sansPlafond || vars.dispo.autorise === 0 ? comptes.raisonRefus(vars.dispo, 1) : null;
          // Étape 4 F4 : derniers bons de dotation du membre (réimprimer, annuler tant que rien n'est remis)
          const dotations = await CarteMouvement.findAll({
            where: { id_carte: (await Carte.findAll({ where: { id_membre: m.id, type: 'famille' }, attributes: ['id'] })).map(c => c.id), type: 'dotation' },
            order: [['date_operation', 'DESC'], ['id', 'DESC']],
            limit: 5,
          });
          const bons = dotations.length ? await BonEnlevement.findAll({ where: { id: dotations.map(d => d.id_bon).filter(Boolean) } }) : [];
          const parId = Object.fromEntries(bons.map(b => [b.id, b]));
          vars.bonsFamille = dotations.map(d => ({ dotation: d, bon: parId[d.id_bon] || null })).filter(x => x.bon);
          vars.peutDoter = peut(req, 'cartes.doter');
          vars.peutException = peut(req, 'cartes.exception');
          vars.exceptions = await operations.exceptionsDuMembre(m.id, { limite: 5 });
          vars.plafondMax = Math.max(...[m.plafond_jour, m.plafond_semaine, m.plafond_mois].filter(v => v !== null && v !== undefined), 0);
          vars.peutAnnuler = peut(req, 'cartes.annuler');
        }
      }
    }
    return res.render('cartes/lire', vars);
  } catch (err) {
    console.error('[Cartes] lire :', err);
    return res.render('cartes/lire', { ...vars, erreur: 'Erreur lors de la lecture de la carte.' });
  }
};

// ── POST /caisse-cartes/doter : numero, quantite → bon + dotation, puis impression ─────
exports.doter = async (req, res) => {
  const numero = String(req.body.numero || '');
  const retour = `/caisse-cartes/lire?numero=${encodeURIComponent(numero)}`;
  try {
    const { carte, erreur } = await lireNumero(numero);
    if (erreur) {
      req.flash('message', { text: erreur, type: 'danger' });
      return res.redirect(retour);
    }
    if (carte.type !== 'famille') {
      req.flash('message', { text: 'Ce n’est pas une carte famille.', type: 'danger' });
      return res.redirect(retour);
    }
    const { bon } = await operations.doterAvecBon({ id_carte: carte.id, quantite: req.body.quantite, id_user: req.session.user.id });
    return res.redirect(`/caisse-cartes/bon/${bon.id}?imprimer=1`);
  } catch (err) {
    if (err instanceof comptes.ErreurCompte || err instanceof operations.ErreurOperation || err instanceof stockEau.ErreurStock) {
      req.flash('message', { text: err.message, type: 'danger' });
      return res.redirect(retour);
    }
    console.error('[Cartes] doter :', err);
    req.flash('message', { text: 'Erreur lors de la dotation.', type: 'danger' });
    return res.redirect(retour);
  }
};

// ── GET /caisse-cartes/bon/:id : bon de dotation à imprimer (QR + récapitulatif), réimpression ──
exports.bon = async (req, res) => {
  try {
    const { bon, carte, membre, dotation } = await operations.bonFamille(req.params.id);
    const dispo = await comptes.disponibleFamille(membre.id);
    return res.render('cartes/bon_famille', {
      bon, carte, membre, dotation, dispo,
      nom: operations.nomMembre(membre),
      qr: stockEau.qrCodeSVG(bon.code),
      codeAffiche: stockEau.formaterCode(bon.code),
      reste: stockEau.resteBon(bon),
    });
  } catch (err) {
    if (err instanceof operations.ErreurOperation) {
      req.flash('message', { text: err.message, type: 'danger' });
      return res.redirect('/caisse-cartes/lire');
    }
    console.error('[Cartes] bon :', err);
    req.flash('message', { text: 'Erreur lors de l’affichage du bon.', type: 'danger' });
    return res.redirect('/caisse-cartes/lire');
  }
};

// ── POST /caisse-cartes/bon/:id/annuler : motif (admin, gestionnaire) ─────────────
exports.annulerBon = async (req, res) => {
  let retour = '/caisse-cartes/lire';
  try {
    const { carte } = await operations.bonFamille(req.params.id);
    if (carte) retour = `/caisse-cartes/lire?numero=${carte.numero}`;
    await operations.annulerBonFamille({ id_bon: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    req.flash('message', { text: 'Bon annulé : la quantité redevient disponible pour le membre.', type: 'success' });
  } catch (err) {
    if (!(err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte)) console.error('[Cartes] annulerBon :', err);
    req.flash('message', { text: err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte ? err.message : 'Erreur lors de l’annulation du bon.', type: 'danger' });
  }
  return res.redirect(retour);
};

module.exports._interne = { lireNumero };

// ── Exceptions depuis la fiche de la carte (Étape 4 F5, admin) ─────────────────────
// POST /caisse-cartes/exception : numero, quantite, motif
exports.accorderException = async (req, res) => {
  const numero = String(req.body.numero || '');
  const retour = `/caisse-cartes/lire?numero=${encodeURIComponent(numero)}`;
  try {
    const { carte, erreur } = await lireNumero(numero);
    if (erreur || carte.type !== 'famille') {
      req.flash('message', { text: erreur || 'Ce n’est pas une carte famille.', type: 'danger' });
      return res.redirect(retour);
    }
    await comptes.accorderException({ id_membre: carte.id_membre, quantite: req.body.quantite, motif: req.body.motif, id_user: req.session.user.id });
    req.flash('message', { text: `Exception de ${Number(req.body.quantite)} sachet(s) accordée : le membre peut être servi.`, type: 'success' });
  } catch (err) {
    if (!(err instanceof comptes.ErreurCompte)) console.error('[Cartes] accorderException :', err);
    req.flash('message', { text: err instanceof comptes.ErreurCompte ? err.message : 'Erreur lors de l’exception.', type: 'danger' });
  }
  return res.redirect(retour);
};

// POST /caisse-cartes/exception/:id/annuler : motif
exports.annulerException = async (req, res) => {
  const lien = await operations.membreDeLException(req.params.id).catch(() => null);
  const retour = lien ? `/caisse-cartes/lire?numero=${lien.carte.numero}` : '/caisse-cartes/lire';
  try {
    await operations.annulerException({ id_mouvement: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    req.flash('message', { text: 'Exception annulée.', type: 'success' });
  } catch (err) {
    const connue = err instanceof comptes.ErreurCompte || err instanceof operations.ErreurOperation;
    if (!connue) console.error('[Cartes] annulerException :', err);
    req.flash('message', { text: connue ? err.message : 'Erreur lors de l’annulation de l’exception.', type: 'danger' });
  }
  return res.redirect(retour);
};

// ── Carte client : chargement (Étape 4 F7) ──────────────────────────────────────────
// POST /caisse-cartes/charger : numero, quantite, prix_unitaire → vente « carte » payée + crédit, puis reçu imprimé
exports.charger = async (req, res) => {
  const numero = String(req.body.numero || '');
  const retour = `/caisse-cartes/lire?numero=${encodeURIComponent(numero)}`;
  try {
    const { carte, erreur } = await lireNumero(numero);
    if (erreur || carte.type !== 'client') {
      req.flash('message', { text: erreur || 'Ce n’est pas une carte client.', type: 'danger' });
      return res.redirect(retour);
    }
    const { mouvement } = await operations.chargerAvecVente({
      id_carte: carte.id, quantite: req.body.quantite, bonus: req.body.bonus, prix_unitaire: req.body.prix_unitaire, user: req.session.user,
    });
    return res.redirect(`/caisse-cartes/recu/${mouvement.id}?imprimer=1`);
  } catch (err) {
    const connue = err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte;
    if (!connue) console.error('[Cartes] charger :', err);
    req.flash('message', { text: connue ? err.message : 'Erreur lors du chargement de la carte.', type: 'danger' });
    return res.redirect(retour);
  }
};

// GET /caisse-cartes/recu/:id : reçu de chargement (réimpression possible)
exports.recu = async (req, res) => {
  try {
    const r = await operations.recuChargement(req.params.id);
    const { client, ...reste } = r;
    return res.render('cartes/recu_chargement', { ...reste, titulaire: client, numeroAffiche: n => `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}` });
  } catch (err) {
    if (!(err instanceof operations.ErreurOperation)) console.error('[Cartes] recu :', err);
    req.flash('message', { text: err instanceof operations.ErreurOperation ? err.message : 'Erreur lors de l’affichage du reçu.', type: 'danger' });
    return res.redirect('/caisse-cartes/lire');
  }
};

// ── Carte client : retrait (Étape 4 F8) ─────────────────────────────────────────────
// POST /caisse-cartes/retirer : numero, quantite → débit + bon, puis impression
exports.retirer = async (req, res) => {
  const numero = String(req.body.numero || '');
  const retour = `/caisse-cartes/lire?numero=${encodeURIComponent(numero)}`;
  try {
    const { carte, erreur } = await lireNumero(numero);
    if (erreur || carte.type !== 'client') {
      req.flash('message', { text: erreur || 'Ce n’est pas une carte client.', type: 'danger' });
      return res.redirect(retour);
    }
    const { bon } = await operations.retirerAvecBon({ id_carte: carte.id, quantite: req.body.quantite, id_user: req.session.user.id });
    return res.redirect(`/caisse-cartes/bon-client/${bon.id}?imprimer=1`);
  } catch (err) {
    const connue = err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte || err instanceof stockEau.ErreurStock;
    if (!connue) console.error('[Cartes] retirer :', err);
    req.flash('message', { text: connue ? err.message : 'Erreur lors du retrait.', type: 'danger' });
    return res.redirect(retour);
  }
};

// GET /caisse-cartes/bon-client/:id : bon de retrait (QR + récapitulatif), réimpression
exports.bonClient = async (req, res) => {
  try {
    const r = await operations.bonCarteClient(req.params.id);
    const { client, ...reste } = r;
    return res.render('cartes/bon_client', {
      ...reste,
      titulaire: client,
      qr: stockEau.qrCodeSVG(r.bon.code),
      codeAffiche: stockEau.formaterCode(r.bon.code),
      reste: stockEau.resteBon(r.bon),
      numeroAffiche: n => `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`,
    });
  } catch (err) {
    if (!(err instanceof operations.ErreurOperation)) console.error('[Cartes] bonClient :', err);
    req.flash('message', { text: err instanceof operations.ErreurOperation ? err.message : 'Erreur lors de l’affichage du bon.', type: 'danger' });
    return res.redirect('/caisse-cartes/lire');
  }
};

// POST /caisse-cartes/bon-client/:id/annuler : motif (admin, gestionnaire)
exports.annulerBonClient = async (req, res) => {
  let retour = '/caisse-cartes/lire';
  try {
    const { carte } = await operations.bonCarteClient(req.params.id);
    if (carte) retour = `/caisse-cartes/lire?numero=${carte.numero}`;
    await operations.annulerBonCarteClient({ id_bon: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    req.flash('message', { text: 'Bon annulé : les sachets reviennent sur la carte.', type: 'success' });
  } catch (err) {
    const connue = err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte;
    if (!connue) console.error('[Cartes] annulerBonClient :', err);
    req.flash('message', { text: connue ? err.message : 'Erreur lors de l’annulation du bon.', type: 'danger' });
  }
  return res.redirect(retour);
};

// ── Carte client : relevé et annulation d'un chargement (Étape 4 F9) ─────────────────
const releve = require('../services/carteReleve');

// GET /caisse-cartes/releve/:client?periode=tout|mois|mois_dernier|libre&du=&au=
exports.releve = async (req, res) => {
  let periode;
  let erreur = null;
  try {
    periode = releve.lirePeriode(req.query);
  } catch (err) {
    if (!(err instanceof releve.ErreurReleve)) throw err;
    erreur = err.message;
    periode = releve.lirePeriode({ periode: 'tout' });
  }
  try {
    const r = await releve.releveClient(req.params.client, periode);
    // « client » est une option d'EJS (rendu « côté navigateur ») : le client passe sous le nom « titulaire »
    const { client, ...reste } = r;
    return res.render('cartes/releve', {
      pageTitle: 'Relevé de la carte',
      ...reste,
      titulaire: client,
      choix: releve.CHOIX,
      erreur,
      message: req.flash('message')[0] || null,
      peutAnnulerChargement: peut(req, 'cartes.annuler_chargement'),
      retour: req.originalUrl,
    });
  } catch (err) {
    if (!(err instanceof releve.ErreurReleve)) console.error('[Cartes] releve :', err);
    req.flash('message', { text: err instanceof releve.ErreurReleve ? err.message : 'Erreur lors du relevé.', type: 'danger' });
    return res.redirect('/caisse-cartes/lire');
  }
};

// POST /caisse-cartes/chargement/:id/annuler : motif, retour (admin)
exports.annulerChargement = async (req, res) => {
  const lien = await operations.carteDuMouvement(req.params.id).catch(() => null);
  const retourDemande = String(req.body.retour || '');
  const retour = retourDemande.startsWith('/caisse-cartes/') ? retourDemande
    : (lien ? `/caisse-cartes/lire?numero=${lien.carte.numero}` : '/caisse-cartes/lire');
  try {
    const { vente } = await operations.annulerChargement({ id_mouvement: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    const montant = vente ? ` Rendez ${new Intl.NumberFormat('fr-FR').format(vente.montant)} F au client.` : '';
    req.flash('message', { text: `Chargement annulé : les sachets sont retirés de la carte et la vente est annulée.${montant}`, type: 'success' });
  } catch (err) {
    const connue = err instanceof operations.ErreurOperation || err instanceof comptes.ErreurCompte;
    if (!connue) console.error('[Cartes] annulerChargement :', err);
    req.flash('message', { text: connue ? err.message : 'Erreur lors de l’annulation du chargement.', type: 'danger' });
  }
  return res.redirect(retour);
};
