// Feuilles de tournée sur le web (Étape 3 : fonctionnalité 3 = commandes, fonctionnalité 4 = réservations) :
// imprimer = créer la tournée (services/tournees.js) puis afficher la feuille à imprimer (QR de la tournée, une ligne
// par bon, colonnes « Livré » et « Signature du client » à remplir à la main) ; réimprimer (même feuille, même QR) ;
// annuler une feuille pas encore partie (motif obligatoire).
// Routes : sous /commandes (droit « commandes » ; annulation « commandes.gerer ») et sous /reservations (droit
// « reservations » ; annulation « tournees.annuler »).
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('../services/stockEau');
const tournees = require('../services/tournees');
const commandesBons = require('../services/commandesBons');
const { aujourdhui } = require('../services/rapport/periode');

const { Commande, Client, Reservation, BonEnlevement, Tournee, TourneeLigne } = db;

const CONFIG = {
  commande: {
    retour: '/commandes/jour', pages: ['/commandes/jour'], base: '/commandes/tournee',
    titre: 'Feuille de tournée — commandes', unite: 'commande',
  },
  reservation: {
    retour: '/reservations/jour', pages: ['/reservations/jour', '/reservations/non-livrees'], base: '/reservations/tournee',
    titre: 'Feuille de tournée — réservations', unite: 'réservation',
  },
};

// Bon d'une commande ou d'une réservation (null si elle n'en a pas : créée avant la bascule)
const bonDe = (type, id) => (type === 'commande'
  ? commandesBons.bonDeCommande(id)
  : BonEnlevement.findOne({ where: { origine_type: 'reservation', origine_id: id } }));

const estErreurMetier = err =>
  err instanceof tournees.ErreurTournee || err instanceof stockEau.ErreurStock || err instanceof commandesBons.ErreurCommande;

// Retour à la page d'où vient la demande (si elle est connue), sinon à la page principale du type
function retour(req, res, type, text, kind) {
  // Les pages des réservations attendent le message en texte JSON (reservationController.renderVars)
  req.flash('message', type === 'reservation' ? JSON.stringify({ type: kind, text }) : { text, type: kind });
  const demande = req.body && req.body.retour;
  return res.redirect(CONFIG[type].pages.includes(demande) ? demande : CONFIG[type].retour);
}

// Feuilles d'aujourd'hui, et celles d'avant pas encore rentrées : [{ tournee, nb, total }]
async function feuillesDuJour(type) {
  const liste = await Tournee.findAll({
    where: {
      type,
      [Op.or]: [{ date_tournee: aujourdhui() }, { statut: { [Op.in]: ['preparee', 'partie'] } }],
    },
    include: [{ model: TourneeLigne, as: 'lignes', attributes: ['quantite_prevue', 'bonus'] }],
    order: [['createdAt', 'DESC']],
  });
  // Total à charger : bonus compris (bonus clients F4)
  return liste.map(t => ({ tournee: t, nb: t.lignes.length, total: t.lignes.reduce((s, l) => s + l.quantite_prevue + (l.bonus || 0), 0) }));
}

// Détail des lignes à imprimer : client, téléphone, (adresse), quantité à livrer, prix, montant
async function lignesAImprimer(tournee) {
  const ids = tournee.lignes.map(l => l.bon.origine_id);
  if (tournee.type === 'reservation') {
    // Réservation : déjà payée (pas de montant à encaisser), adresse de livraison
    const reservations = await Reservation.findAll({ where: { id: { [Op.in]: ids } } });
    const parIdR = Object.fromEntries(reservations.map(r => [r.id, r]));
    return tournee.lignes.map(l => {
      const r = parIdR[l.bon.origine_id];
      return {
        client: l.bon.beneficiaire || (r ? r.nom_prenom : '-'),
        telephone: r ? r.telephone : null,
        adresse: r ? r.adresse : null,
        reference: r ? `Réservation n° ${r.id}` : '',
        quantite: l.quantite_prevue,
        prix: 0,
        montant: 0,
      };
    });
  }
  const commandes = await Commande.findAll({ where: { id: { [Op.in]: ids } }, include: [{ model: Client, attributes: ['nom', 'prenom'] }] });
  const parId = Object.fromEntries(commandes.map(c => [c.id, c]));
  return tournee.lignes.map(l => {
    const c = parId[l.bon.origine_id];
    const prix = c ? c.prix_unitaire : 0;
    return {
      client: l.bon.beneficiaire || (c && c.Client ? `${c.Client.nom} ${c.Client.prenom || ''}`.trim() : '-'),
      telephone: c ? c.telephone : null,
      reference: c ? `Commande n° ${c.id}` : '',
      quantite: l.quantite_prevue,
      bonus: l.bonus || 0, // bonus clients F4 : offert, chargé en plus, jamais payé
      prix,
      montant: l.quantite_prevue * prix,
    };
  });
}

// ── POST …/tournee : ids (commandes cochées), livreur, immatriculation → création puis feuille ──
function creer(type) {
  return async (req, res) => {
    const ids = [].concat(req.body.ids || []).map(Number).filter(n => Number.isInteger(n) && n > 0);
    const livreur = String(req.body.livreur || '').trim();
    const immatriculation = String(req.body.immatriculation || '').trim();
    if (!ids.length) return retour(req, res, type, `Cochez au moins une ${CONFIG[type].unite} à mettre sur la feuille.`, 'danger');
    if (!livreur || !immatriculation) {
      return retour(req, res, type, 'Le nom du chauffeur et l’immatriculation du véhicule sont obligatoires.', 'danger');
    }
    try {
      const idsBons = [];
      const bonus = {}; // bonus clients F4 : « bonus_<id commande> » → { id_bon: saisi }
      for (const id of ids) {
        const bon = await bonDe(type, id);
        if (!bon) return retour(req, res, type, `La ${CONFIG[type].unite} n° ${id} n’a pas de bon d’enlèvement.`, 'danger');
        idsBons.push(bon.id);
        if (type === 'commande') bonus[bon.id] = req.body[`bonus_${id}`];
      }
      const t = await tournees.creerTournee({ type, ids_bons: idsBons, livreur, immatriculation, id_user: req.session.user.id, bonus });
      return res.redirect(`${CONFIG[type].base}/${t.id}/feuille?imprimer=1`);
    } catch (err) {
      if (estErreurMetier(err)) return retour(req, res, type, err.message, 'danger');
      console.error('[Tournées] creer :', err);
      return retour(req, res, type, 'Erreur lors de la création de la feuille.', 'danger');
    }
  };
}

// ── GET …/tournee/:id/feuille : feuille à imprimer (aussi pour réimprimer : même QR) ──
function feuille(type) {
  return async (req, res) => {
    try {
      const t = await Tournee.findByPk(Number(req.params.id) || 0);
      if (!t || t.type !== type) return retour(req, res, type, 'Feuille de tournée introuvable.', 'danger');
      const tournee = await tournees.trouverTournee(t.code);
      const lignes = await lignesAImprimer(tournee);
      return res.render('tournees/feuille', {
        tournee,
        lignes,
        titre: CONFIG[type].titre,
        retour: CONFIG[type].retour,
        estReservation: type === 'reservation',
        qr: stockEau.qrCodeSVG(tournee.code),
        codeAffiche: stockEau.formaterCode(tournee.code),
        totalQuantite: lignes.reduce((s, l) => s + l.quantite, 0),
        totalBonus: lignes.reduce((s, l) => s + (l.bonus || 0), 0),
        totalMontant: lignes.reduce((s, l) => s + l.montant, 0),
      });
    } catch (err) {
      console.error('[Tournées] feuille :', err);
      return retour(req, res, type, 'Erreur lors de l’affichage de la feuille.', 'danger');
    }
  };
}

// ── POST …/tournee/:id/annuler : motif obligatoire, feuille pas encore partie ──
function annuler(type) {
  return async (req, res) => {
    try {
      const t = await Tournee.findByPk(Number(req.params.id) || 0);
      if (!t || t.type !== type) return retour(req, res, type, 'Feuille de tournée introuvable.', 'danger');
      await tournees.annulerTournee({ id_tournee: t.id, motif: req.body.motif, id_user: req.session.user.id });
      return retour(req, res, type, `Feuille n° ${stockEau.formaterCode(t.code)} annulée : ses ${CONFIG[type].unite}s peuvent repartir sur une autre feuille.`, 'success');
    } catch (err) {
      if (estErreurMetier(err)) return retour(req, res, type, err.message, 'danger');
      console.error('[Tournées] annuler :', err);
      return retour(req, res, type, 'Erreur lors de l’annulation de la feuille.', 'danger');
    }
  };
}

// Tournée non rentrée de chaque bon : { id_bon: { code, statut } } (cases non cochables des listes)
async function tourneesEnCours(idsBons) {
  return tournees.tourneesActivesDesBons(idsBons);
}

module.exports = { creer, feuille, annuler, feuillesDuJour, tourneesEnCours, CONFIG };
