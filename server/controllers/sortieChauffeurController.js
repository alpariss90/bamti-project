// Sorties chauffeur, fonctionnalité 2 : la page de l'admin (autoriser, modifier, annuler avant le chargement,
// suivre les sorties d'un jour). Règles : services/sortiesChauffeur.js. Droits : sorties (voir), sorties.gerer (agir).
const crypto = require('crypto');
const db = require('../models');
const { peut: peutVoir } = require('../middleware/autorise');
const sc = require('../services/sortiesChauffeur');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');
const STOCK = require('../config/stock');
const { SEUIL_BONUS } = require('../services/bonus');
const { ID_CLIENT_ANONYME } = require('../config/constantes');

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const estUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const fmt = n => new Intl.NumberFormat('fr-FR').format(n);

// Retour à la page (en gardant le jour affiché)
function retourPage(req, res, msg, type, date) {
  req.flash('message', { text: msg, type });
  return res.redirect(`/sorties-chauffeur/index${estDate(date) ? `?date=${date}` : ''}`);
}

// Formulaire « Autoriser » envoyé deux fois (double clic, retour arrière) : une seule sortie.
// Les jetons déjà utilisés sont gardés dans la session (les 20 derniers).
function jetonDejaUtilise(req, jeton) {
  if (!estUuid(jeton)) return false;
  const utilises = req.session.sortiesJetons || [];
  if (utilises.includes(jeton)) return true;
  req.session.sortiesJetons = [...utilises, jeton].slice(-20);
  return false;
}

function erreur(req, res, err, contexte, date) {
  if (err instanceof sc.ErreurSortie || err instanceof stockEau.ErreurStock) return retourPage(req, res, err.message, 'danger', date);
  console.error(`[Sorties chauffeur] ${contexte} :`, err);
  return retourPage(req, res, 'Erreur inattendue : rien n’a été modifié.', 'danger', date);
}

// ── GET /sorties-chauffeur/index[?date=AAAA-MM-JJ&statut=…] ───────────────────────
exports.index = async (req, res) => {
  const jour = aujourdhui();
  const date = estDate(req.query.date) ? req.query.date : jour;
  const statut = sc.STATUTS[req.query.statut] ? req.query.statut : '';
  try {
    const duJour = await sc.liste({ date });
    const sorties = (statut ? duJour.filter(s => s.statut === statut) : duJour).map(s => ({
      id: s.id,
      cree_le: s.createdAt,
      chauffeur: s.chauffeur,
      immatriculation: s.immatriculation,
      quantite: s.quantite,
      statut: s.statut,
      code: s.bon ? stockEau.formaterCode(s.bon.code) : '-',
      ramene: s.ramene,
      consomme: sc.consomme(s),
      manque: s.manque,
      motif_annulation: s.motif_annulation,
    }));

    // Résumé du jour (toutes les sorties, quel que soit le filtre)
    const somme = statuts => duJour.filter(s => statuts.includes(s.statut));
    const resume = {
      aCharger: { nb: somme(['autorisee']).length, sachets: somme(['autorisee']).reduce((t, s) => t + s.quantite, 0) },
      enVille: { nb: somme(['chargee']).length, sachets: somme(['chargee']).reduce((t, s) => t + s.quantite, 0) },
      rentrees: { nb: somme(['rentree', 'repartie']).length, sachets: somme(['rentree', 'repartie']).reduce((t, s) => t + (sc.consomme(s) || 0), 0) },
    };

    res.render('sorties_chauffeur/index', {
      pageTitle: 'Sorties chauffeur',
      date,
      estAujourdhui: date === jour,
      statut,
      STATUTS: sc.STATUTS,
      sorties,
      resume,
      bonsActifs: STOCK.bonsActifs,
      jeton: crypto.randomUUID(),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Sorties chauffeur] index :', err);
    req.flash('message', { text: 'Erreur lors du chargement des sorties chauffeur.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── POST /sorties-chauffeur/create : quantite, chauffeur, immatriculation, jeton ───
exports.create = async (req, res) => {
  if (jetonDejaUtilise(req, req.body.jeton)) {
    return retourPage(req, res, 'Sortie déjà enregistrée (formulaire envoyé deux fois) : aucune autre sortie n’a été créée.', 'warning');
  }
  try {
    const sortie = await sc.creer({
      quantite: req.body.quantite,
      chauffeur: req.body.chauffeur,
      immatriculation: req.body.immatriculation,
      id_user: req.session.user.id,
    });
    const bon = await sortie.getBon();
    return retourPage(req, res,
      `Sortie n° ${sortie.id} autorisée : ${fmt(sortie.quantite)} sachets pour ${sortie.chauffeur} (${sortie.immatriculation}). `
      + `Bon n° ${stockEau.formaterCode(bon.code)} : le chauffeur le récupère à la caisse.`, 'success');
  } catch (err) {
    return erreur(req, res, err, 'create');
  }
};

// ── POST /sorties-chauffeur/modifier/:id : quantite, chauffeur, immatriculation, date (page) ───
exports.modifier = async (req, res) => {
  try {
    const sortie = await sc.modifier({
      id_sortie: req.params.id,
      quantite: req.body.quantite,
      chauffeur: req.body.chauffeur,
      immatriculation: req.body.immatriculation,
    });
    return retourPage(req, res,
      `Sortie n° ${sortie.id} modifiée : ${fmt(sortie.quantite)} sachets, ${sortie.chauffeur} (${sortie.immatriculation}). `
      + 'Le numéro du bon ne change pas ; faites réimprimer le bon à la caisse si la quantité a changé.', 'success', req.body.date);
  } catch (err) {
    return erreur(req, res, err, 'modifier', req.body.date);
  }
};

// ── GET /sorties-chauffeur/caisse : sorties du jour à remettre aux chauffeurs (caissière) ───
// Autorisées : bon à imprimer (ou réimprimer). Déjà chargées ou annulées aujourd'hui : rappel, sans bouton.
exports.caisse = async (req, res) => {
  try {
    const sorties = (await sc.liste({ date: aujourdhui() })).map(s => ({
      id: s.id,
      cree_le: s.createdAt,
      chauffeur: s.chauffeur,
      immatriculation: s.immatriculation,
      quantite: s.quantite,
      statut: s.statut,
      code: s.bon ? stockEau.formaterCode(s.bon.code) : '-',
    }));
    res.render('sorties_chauffeur/caisse', {
      pageTitle: 'Sorties à imprimer',
      aImprimer: sorties.filter(s => s.statut === 'autorisee'),
      autres: sorties.filter(s => s.statut !== 'autorisee'),
      STATUTS: sc.STATUTS,
      bonsActifs: STOCK.bonsActifs,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Sorties chauffeur] caisse :', err);
    req.flash('message', { text: 'Erreur lors du chargement des sorties à imprimer.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── GET /sorties-chauffeur/bon/:id[?imprimer=1] : le bon à remettre au chauffeur (QR du bon) ───
// Seulement tant que la sortie n'est pas chargée : c'est le papier que l'usine scanne au chargement.
exports.bon = async (req, res) => {
  const retour = msg => {
    req.flash('message', { text: msg, type: 'danger' });
    return res.redirect('/sorties-chauffeur/caisse');
  };
  try {
    const sortie = await db.SortieChauffeur.findByPk(Number(req.params.id) || 0, { include: [{ model: db.BonEnlevement, as: 'bon' }] });
    if (!sortie || !sortie.bon) return retour('Sortie chauffeur introuvable.');
    if (sortie.statut !== 'autorisee') {
      return retour(`Le bon de la sortie n° ${sortie.id} ne s’imprime plus : ${sc.STATUTS[sortie.statut].toLowerCase()}.`);
    }
    return res.render('sorties_chauffeur/bon', {
      sortie,
      qr: stockEau.qrCodeSVG(sortie.bon.code),
      codeAffiche: stockEau.formaterCode(sortie.bon.code),
      imprimePar: req.session.user.nom || req.session.user.login,
      retour: peutVoir(req, 'sorties') ? '/sorties-chauffeur/index' : '/sorties-chauffeur/caisse',
    });
  } catch (err) {
    console.error('[Sorties chauffeur] bon :', err);
    return retour('Erreur lors de l’affichage du bon.');
  }
};

// ── Usine (F4) : chargement et retour depuis l'écran « Retrait de sachets » ─────────
// Retour sur ce bon dans l'écran Retrait, avec le message
function retourRetrait(req, res, msg, type, code) {
  req.flash('message', { text: msg, type });
  const c = stockEau.normaliserCode(code);
  return res.redirect(c ? `/retrait/index?code=${encodeURIComponent(c)}` : '/retrait/index');
}

function erreurUsine(req, res, err, contexte) {
  if (err instanceof sc.ErreurSortie || err instanceof stockEau.ErreurStock) return retourRetrait(req, res, err.message, 'danger', req.body.code);
  console.error(`[Sorties chauffeur] ${contexte} :`, err);
  return retourRetrait(req, res, 'Erreur inattendue : rien n’a été modifié.', 'danger', req.body.code);
}

// ── POST /sorties-chauffeur/charger : code, uuid — toute la quantité ───────────────
exports.charger = async (req, res) => {
  try {
    const sortie = await sc.charger({
      code: req.body.code,
      id_user: req.session.user.id,
      source: 'web',
      uuid: estUuid(req.body.uuid) ? req.body.uuid : undefined,
    });
    return retourRetrait(req, res,
      `Sortie n° ${sortie.id} chargée : ${fmt(sortie.quantite)} sachets remis à ${sortie.chauffeur} (${sortie.immatriculation}). `
      + 'Au retour, scannez de nouveau ce bon pour saisir les sachets ramenés.', 'success', req.body.code);
  } catch (err) {
    return erreurUsine(req, res, err, 'charger');
  }
};

// ── POST /sorties-chauffeur/retour : code, ramene, commentaire, uuid ───────────────
exports.retour = async (req, res) => {
  try {
    const sortie = await sc.enregistrerRetour({
      code: req.body.code,
      ramene: req.body.ramene,
      commentaire: req.body.commentaire,
      id_user: req.session.user.id,
      source: 'web',
      uuid: estUuid(req.body.uuid) ? req.body.uuid : undefined,
    });
    return retourRetrait(req, res,
      `Retour de la sortie n° ${sortie.id} enregistré : ${fmt(sortie.ramene)} sachet(s) ramené(s), remis en stock. `
      + `Consommés en ville : ${fmt(sc.consomme(sortie))}. Le bureau va maintenant répartir les ventes.`, 'success', req.body.code);
  } catch (err) {
    return erreurUsine(req, res, err, 'retour');
  }
};

// ── Répartition (F6, admin et gestionnaire) ──────────────────────────────────────

const nomClient = c => (c ? [c.nom, c.prenom].filter(Boolean).join(' ') : '-');

// ── GET /sorties-chauffeur/repartition[?date=AAAA-MM-JJ] : rentrées à répartir (tous jours) + réparties du jour ──
exports.repartition = async (req, res) => {
  const date = estDate(req.query.date) ? req.query.date : aujourdhui();
  try {
    const [aRepartir, reparties] = await Promise.all([sc.liste({ statut: 'rentree' }), sc.liste({ date, statut: 'repartie' })]);
    const ligne = s => ({
      id: s.id, date_sortie: s.date_sortie, chauffeur: s.chauffeur, immatriculation: s.immatriculation,
      quantite: s.quantite, ramene: s.ramene, consomme: sc.consomme(s), vendu: s.vendu, bonus: s.bonus, manque: s.manque,
    });
    res.render('sorties_chauffeur/repartition', {
      pageTitle: 'Sorties à répartir',
      date,
      aRepartir: aRepartir.map(ligne).reverse(), // la plus ancienne d'abord
      reparties: reparties.map(ligne),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Sorties chauffeur] repartition :', err);
    req.flash('message', { text: 'Erreur lors du chargement des sorties à répartir.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── GET /sorties-chauffeur/sortie/:id : fiche — formulaire de répartition (rentrée) ou ventes (répartie) ──
exports.fiche = async (req, res) => {
  try {
    const sortie = await db.SortieChauffeur.findByPk(Number(req.params.id) || 0, { include: [{ model: db.BonEnlevement, as: 'bon' }] });
    if (!sortie) {
      req.flash('message', { text: 'Sortie chauffeur introuvable.', type: 'danger' });
      return res.redirect('/sorties-chauffeur/repartition');
    }
    const ventes = await db.Vente.findAll({
      where: { id_sortie: sortie.id },
      include: [{ model: db.Client, attributes: ['nom', 'prenom'] }, { model: db.Paiement, attributes: ['montant'] }],
      order: [['id', 'ASC']],
    });
    const repartiteur = sortie.id_user_repartition ? await db.User.findByPk(sortie.id_user_repartition, { attributes: ['nom', 'login'] }) : null;
    res.render('sorties_chauffeur/fiche', {
      pageTitle: `Sortie chauffeur n° ${sortie.id}`,
      sortie,
      code: sortie.bon ? stockEau.formaterCode(sortie.bon.code) : '-',
      consomme: sc.consomme(sortie),
      STATUTS: sc.STATUTS,
      ventes: ventes.map(v => {
        const recu = (v.Paiements || []).reduce((s, p) => s + Number(p.montant), 0);
        // Les DECIMAL arrivent en texte : convertis pour les totaux de la vue
        const montant = Number(v.montant);
        return { id: v.id, client: nomClient(v.Client), quantite: Number(v.quantite), bonus: Number(v.bonus) || 0, prix_unitaire: Number(v.prix_unitaire), montant, recu, reste: Math.max(montant - recu, 0) };
      }),
      repartiePar: repartiteur ? (repartiteur.nom || repartiteur.login) : null,
      // Formulaire : seulement pour une sortie rentrée
      clients: sortie.statut === 'rentree' ? await db.Client.findAll({ attributes: ['id', 'nom', 'prenom'], order: [['nom', 'ASC']] }) : [],
      regleBonus: { seuil: SEUIL_BONUS, anonyme: ID_CLIENT_ANONYME },
      // La personne qui répartit encaisse : l'admin ne clôture pas, le gestionnaire si
      encaisseDansSaCaisse: req.session.user.profil !== 'admin',
      saisie: (() => { try { return JSON.parse(req.flash('saisie')[0] || '[]'); } catch (e) { return []; } })(),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Sorties chauffeur] fiche :', err);
    req.flash('message', { text: 'Erreur lors de l’affichage de la sortie.', type: 'danger' });
    return res.redirect('/sorties-chauffeur/repartition');
  }
};

// Lignes du formulaire (lignes[0][id_client]…) → tableau, dans l'ordre. Au-delà de 20 lignes, le formulaire
// arrive en objet { '0': …, '21': … } (limite de express.urlencoded) : on le remet en tableau.
function lireLignes(brut) {
  if (!brut) return [];
  const lignes = Array.isArray(brut) ? brut : Object.keys(brut).sort((a, b) => Number(a) - Number(b)).map(k => brut[k]);
  // Ligne entièrement vide (ajoutée puis pas remplie) : ignorée
  return lignes.filter(l => l && ['id_client', 'quantite', 'prix_unitaire', 'bonus', 'montant_recu'].some(c => String(l[c] ?? '').trim() !== ''));
}

// ── POST /sorties-chauffeur/repartir/:id : lignes[n][id_client, quantite, prix_unitaire, bonus, paiement, montant_recu] ──
exports.repartir = async (req, res) => {
  const fiche = `/sorties-chauffeur/sortie/${Number(req.params.id) || 0}`;
  try {
    // Garde-fou : le formulaire annonce son nombre de lignes. S'il en manque à l'arrivée (limite de champs du
    // formulaire, page incomplète), on refuse plutôt que d'enregistrer un faux manque du chauffeur.
    const brut = req.body.lignes;
    const recues = !brut ? 0 : (Array.isArray(brut) ? brut.length : Object.keys(brut).length);
    if (String(req.body.nb_lignes ?? '') === '' || Number(req.body.nb_lignes) !== recues) {
      throw new sc.ErreurSortie('Le formulaire n’est pas arrivé complet (lignes manquantes).');
    }
    const sortie = await sc.repartir({ id_sortie: req.params.id, lignes: lireLignes(brut), user: req.session.user });
    const texteManque = sortie.manque > 0
      ? ` Manque du chauffeur : ${fmt(sortie.manque)} sachet(s).`
      : ' Aucun manque.';
    req.flash('message', {
      text: `Sortie n° ${sortie.id} répartie : ${fmt(sortie.vendu)} sachet(s) vendu(s), ${fmt(sortie.bonus)} de bonus.${texteManque}`,
      type: sortie.manque > 0 ? 'warning' : 'success',
    });
    return res.redirect(fiche);
  } catch (err) {
    if (err instanceof sc.ErreurSortie || err instanceof stockEau.ErreurStock) {
      req.flash('message', { text: `${err.message} Rien n’a été enregistré : corrigez et validez de nouveau.`, type: 'danger' });
      // Ce qui a été saisi est remis dans le formulaire
      req.flash('saisie', JSON.stringify(lireLignes(req.body.lignes)));
      return res.redirect(fiche);
    }
    console.error('[Sorties chauffeur] repartir :', err);
    req.flash('message', { text: 'Erreur inattendue : rien n’a été enregistré.', type: 'danger' });
    return res.redirect(fiche);
  }
};

// ── GET /sorties-chauffeur/historique?du&au&chauffeur[&imprimer=1] : historique et manques par chauffeur (F8) ──
exports.historique = async (req, res) => {
  const au = estDate(req.query.au) ? req.query.au : aujourdhui();
  const du = estDate(req.query.du) ? req.query.du : `${au.slice(0, 7)}-01`; // mois en cours par défaut
  const filtres = du <= au ? { du, au } : { du: au, au: du };
  filtres.chauffeur = String(req.query.chauffeur || '').trim().slice(0, 100);
  try {
    const donnees = { ...await sc.historique(filtres), filtres };
    if (req.query.imprimer) return res.render('sorties_chauffeur/historique_impression', donnees);
    return res.render('sorties_chauffeur/historique', {
      ...donnees,
      pageTitle: 'Historique des sorties',
      peutRepartir: peutVoir(req, 'sorties.repartir'),
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Sorties chauffeur] historique :', err);
    req.flash('message', { text: 'Erreur lors du chargement de l’historique des sorties.', type: 'danger' });
    return res.redirect('/');
  }
};

// ── POST /sorties-chauffeur/annuler/:id : motif, date (page) ───────────────────────
exports.annuler = async (req, res) => {
  try {
    const sortie = await sc.annuler({ id_sortie: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    return retourPage(req, res, `Sortie n° ${sortie.id} annulée : son bon ne peut plus être chargé à l’usine.`, 'success', req.body.date);
  } catch (err) {
    return erreur(req, res, err, 'annuler', req.body.date);
  }
};
