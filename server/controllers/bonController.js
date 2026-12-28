// Bons non soldés (stock réel) : sachets payés mais pas encore retirés, par bon et par client, avec leur ancienneté.
// Aucune action automatique sur ces bons (décision de conception) : ils restent valables et visibles ici.
// Le total de la liste (sans filtre) est égal au stock engagé (services/stockEau.js). Droit : stock.bons.
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');
const STOCK = require('../config/stock');

const { BonEnlevement, Client, Reservation } = db;

const ID_CLIENT_ANONYME = 1; // client des réservations et des ventes sans client connu

const LIBELLES_ORIGINE = {
  vente: 'Vente',
  commande: 'Commande',
  reservation: 'Réservation',
  ticket: 'Ticket',
  carte_famille: 'Carte famille',
  carte_prepaye: 'Carte client prépayé',
  revendeur: 'Chargement revendeur',
  sortie: 'Sortie chauffeur',
};

// Nombre de jours entre deux dates 'AAAA-MM-JJ'
function joursEntre(debut, fin) {
  const jour = d => Date.UTC(...String(d).slice(0, 10).split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0)));
  return Math.max(Math.round((jour(fin) - jour(debut)) / 86400000), 0);
}

// Couleur de l'ancienneté (seuils réglables dans config/stock.js)
function niveauAnciennete(jours) {
  if (jours >= STOCK.ancienneteRouge) return 'rouge';
  if (jours >= STOCK.ancienneteOrange) return 'orange';
  return 'normal';
}

const nomClient = c => [c.nom, c.prenom].filter(Boolean).join(' ');

// Bons ouverts ou partiels, avec client, téléphone et ancienneté, du plus ancien au plus récent
async function chargerBons() {
  const bons = await BonEnlevement.findAll({
    where: { statut: { [Op.in]: ['ouvert', 'partiel'] } },
    include: [{ model: Client, as: 'client', attributes: ['id', 'nom', 'prenom', 'telephone'] }],
    order: [['date_bon', 'ASC'], ['id', 'ASC']],
  });

  // Téléphone des réservations (le client est « Anonyme », le téléphone est sur la réservation)
  const idsReservations = bons.filter(b => b.origine_type === 'reservation' && b.origine_id).map(b => b.origine_id);
  const reservations = idsReservations.length
    ? await Reservation.findAll({ where: { id: { [Op.in]: idsReservations } }, attributes: ['id', 'telephone'], raw: true })
    : [];
  const telReservation = Object.fromEntries(reservations.map(r => [r.id, r.telephone]));

  const jour = aujourdhui();
  return bons.map(b => {
    const clientConnu = b.client && b.id_client !== ID_CLIENT_ANONYME;
    const anciennete = joursEntre(b.date_bon, jour);
    return {
      code: b.code,
      date_bon: b.date_bon,
      anciennete,
      niveau: niveauAnciennete(anciennete),
      origine_type: b.origine_type,
      origine: `${LIBELLES_ORIGINE[b.origine_type] || b.origine_type}${b.origine_id ? ` n° ${b.origine_id}` : ''}`,
      // Nom affiché : le bénéficiaire du bon (nom de la réservation, du membre…), sinon le client
      nom: b.beneficiaire || (b.client ? nomClient(b.client) : '-'),
      telephone: (b.origine_type === 'reservation' ? telReservation[b.origine_id] : null) || (b.client ? b.client.telephone : null) || '',
      // Regroupement par client : le client connu, sinon le nom du bénéficiaire (client Anonyme)
      cleClient: clientConnu ? `c${b.id_client}` : `n${String(b.beneficiaire || '').trim().toLowerCase()}`,
      quantite_due: b.quantite_due,
      quantite_enlevee: b.quantite_enlevee,
      reste: stockEau.resteBon(b),
      statut: b.statut,
    };
  });
}

// Filtres de la page : recherche (nom, téléphone ou numéro de bon), origine, ancienneté minimale
function filtrer(bons, { q, origine, age }) {
  const texte = String(q || '').trim().toLowerCase();
  // Numéro de bon ou téléphone : seulement si la saisie contient des chiffres (« Hélène » n'est pas un numéro)
  const chiffres = /\d/.test(String(q || '')) ? String(q).replace(/\D/g, '') : '';
  const ageMin = Number(age) || 0;
  return bons.filter(b =>
    (!texte || b.nom.toLowerCase().includes(texte) || (chiffres && (b.code.includes(chiffres) || b.telephone.replace(/\D/g, '').includes(chiffres))))
    && (!origine || b.origine_type === origine)
    && b.anciennete >= ageMin);
}

// Un résumé par client : nombre de bons, sachets à retirer, plus vieux bon ; le plus gros reste en premier
function parClient(bons) {
  const groupes = new Map();
  for (const b of bons) {
    const g = groupes.get(b.cleClient) || { nom: b.nom, telephone: b.telephone, nb_bons: 0, reste: 0, anciennete: 0 };
    g.nb_bons += 1;
    g.reste += b.reste;
    g.anciennete = Math.max(g.anciennete, b.anciennete);
    if (!g.telephone) g.telephone = b.telephone;
    groupes.set(b.cleClient, g);
  }
  return [...groupes.values()]
    .map(g => ({ ...g, niveau: niveauAnciennete(g.anciennete) }))
    .sort((a, b) => b.reste - a.reste || b.anciennete - a.anciennete);
}

// ── GET /bons/index[?onglet=clients&q=…&origine=…&age=…] ─────────────────────────
exports.nonSoldes = async (req, res) => {
  const filtres = {
    q: String(req.query.q || '').trim(),
    origine: LIBELLES_ORIGINE[req.query.origine] ? req.query.origine : '',
    age: ['7', '30'].includes(String(req.query.age)) ? String(req.query.age) : '',
  };
  const onglet = req.query.onglet === 'clients' ? 'clients' : 'bons';
  try {
    const tous = await chargerBons();
    const bons = filtrer(tous, filtres);
    res.render('bons/index', {
      pageTitle: 'Bons non soldés',
      onglet,
      filtres,
      bons,
      clients: parClient(bons),
      totalReste: bons.reduce((s, b) => s + b.reste, 0),
      // Total sans filtre = stock engagé
      totalEngage: tous.reduce((s, b) => s + b.reste, 0),
      filtreActif: Boolean(filtres.q || filtres.origine || filtres.age),
      LIBELLES_ORIGINE,
      SEUILS: { orange: STOCK.ancienneteOrange, rouge: STOCK.ancienneteRouge },
      formaterCode: stockEau.formaterCode,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Bons] non soldés :', err);
    req.flash('message', { text: 'Erreur lors du chargement des bons non soldés.', type: 'danger' });
    return res.redirect('/');
  }
};

// Pour les tests
exports._interne = { joursEntre, niveauAnciennete };
