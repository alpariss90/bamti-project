const { now } = require('sequelize/lib/utils');
const db = require('../models');

const {sequelize, Vente, Paiement, Ticket} = db;
const Client = db.Client;
const { enregistrerSortieSachet } = require('./stockSachetController');
const { verifierJourneeNonCloturee } = require('../services/caisse');
const { montantRecu, datePaiement } = require('../services/premierPaiement');
const { PRIX_UNITAIRE_TICKET } = require('../config/constantes');
const STOCK = require('../config/stock');
const stockEau = require('../services/stockEau');
const ticketsBons = require('../services/ticketsBons');
const { lireBonus, SEUIL_BONUS } = require('../services/bonus');
const { ID_CLIENT_ANONYME } = require('../config/constantes');

// Stock d'eau d'un ticket (Étape 3, fonctionnalité 8 ; règles dans services/ticketsBons.js) :
//  - avant la bascule (bonsActifs: false) : comme avant (sortie de stock à « Effectuer vente ») ;
//  - après : bon à la création ; la caissière REMET le bon (fiche avec QR) ; l'usine scanne et retire ; « LIVRE »
//    automatique ; « Effectuer vente » = vente du RETIRÉ, sans toucher au stock ; ticket sans bon (livré avant la
//    bascule) : vente sans sortie de stock.
const { STATUT } = ticketsBons;
const estErreurMetier = err => err instanceof ticketsBons.ErreurTicket || err instanceof stockEau.ErreurStock;

// Bons des tickets affichés : { id_ticket: { code, retire, reste, statut } }
async function bonsDesTickets(ids) {
  if (!ids.length) return {};
  const bons = await db.BonEnlevement.findAll({ where: { origine_type: 'ticket', origine_id: ids } });
  return Object.fromEntries(bons.map(b => [b.origine_id, {
    code: b.code, retire: b.quantite_enlevee, reste: stockEau.resteBon(b), statut: b.statut, du: b.quantite_due,
  }]));
}

//  Fonction utilitaire pour rediriger avec message flash
function redirectWithMessage(req, res, msg, type = 'success', path = '/tickets/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

function redirectWithMessagevente(req, res, msg, type = 'success', path = '/ventes/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

//  Liste des commandes

exports.list = async (req, res) => {
  console.log('++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++');

  try {
    // Récupérer toutes les commandes et inclure les informations du client
    const tickets = await Ticket.findAll({
      include: [
        {
          model: Client,
          attributes: ['id', 'nom', 'prenom']
        }
      ],
      order: [['id', 'DESC']] // tri par date
    });



    // Récupérer tous les clients pour le formulaire de sélection
    const clients = await Client.findAll({
      order: [['nom', 'ASC'], ['prenom', 'ASC']]
    });

    // Render la vue
    res.render('tickets/index', {
      tickets: tickets.filter(t => t.statut !== STATUT.ANNULE),
      clients,
      bons: await bonsDesTickets(tickets.map(t => t.id)),
      bonsActifs: STOCK.bonsActifs,
      formaterCode: stockEau.formaterCode,
      prixUnitaireTicket: PRIX_UNITAIRE_TICKET,
      regleBonus: { seuil: SEUIL_BONUS, anonyme: ID_CLIENT_ANONYME },
      message: req.flash('message')[0] || null,
      pageTitle: 'Gestion des Tickets'
    });
  } catch (err) {
    console.error('Erreur lors du chargement des tickets :', err);
    return redirectWithMessage(req, res, 'Erreur serveur lors du chargement des tickets.', 'danger');
  }
};

//  Créer ou modifier une commande
exports.createOrUpdate = async (req, res) => {
  const { id, id_client, quantite, nom_chauffeur, marque_voiture } = req.body;

  // Validation de base
  if (!id_client || !quantite || !nom_chauffeur  || !marque_voiture) {
    return redirectWithMessage(req, res, 'Tous les champs sont obligatoires.', 'danger');
  }

  // Bonus clients F3 (services/bonus.js) : à partir de 50 sachets, obligatoire (0 accepté) ; jamais pour « Anonyme »
  const { bonus, erreur: erreurBonus } = lireBonus({ quantite, bonus: req.body.bonus, id_client });
  if (erreurBonus) return redirectWithMessage(req, res, erreurBonus, 'danger');


  try {
    let statut='NON LIVRE'
    if (id) {
      //  Mise à jour
      const ticket = await Ticket.findByPk(id);
      if (!ticket) {
        return redirectWithMessage(req, res, 'Ticket introuvable.', 'danger');
      }

      // Avec un bon (après la bascule) : seulement tant que rien n'est retiré ; le bon suit ; le statut ne change pas
      await sequelize.transaction(async t => {
        const bon = await ticketsBons.bonDeTicket(ticket.id, t, true);
        if (bon) ticketsBons.verifierModifiable(ticket, bon);
        await ticket.update({ id_client, quantite, bonus, nom_chauffeur, marque_voiture, ...(bon ? {} : { statut }) }, { transaction: t });
        if (bon) {
          await stockEau.modifierQuantiteBon(bon.id, quantite, t, bonus);
          await bon.update({ id_client, beneficiaire: await ticketsBons.beneficiaire(ticket, t) }, { transaction: t });
        }
      });
      return redirectWithMessage(req, res, 'Ticket mise à jour avec succès.', 'warning');
    } else {
      //  Création (après la bascule : avec son bon d'enlèvement)
      let texteBon = '';
      await sequelize.transaction(async t => {
        const ticket = await Ticket.create({ id_client, quantite, bonus, nom_chauffeur, marque_voiture, statut, id_user: req.session?.user?.id || null }, { transaction: t });
        if (STOCK.bonsActifs) {
          const bon = await ticketsBons.creerBonTicket(ticket, req.session?.user?.id, t);
          texteBon = ` Bon d’enlèvement n° ${stockEau.formaterCode(bon.code)} (à remettre par la caisse quand la personne arrive).`;
        }
      });
      return redirectWithMessage(req, res, `Ticket créée avec succès.${texteBon}`, 'success');
    }
  } catch (err) {
    if (estErreurMetier(err)) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('Erreur lors de la création/mise à jour du ticket :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la création ou modification du ticket.', 'danger');
  }
};



exports.livrer = async (req, res) => {

  const id=req.params.id;

  try {
    if (id) {
      //  Mise à jour
      const ticket = await Ticket.findByPk(id);
      if (!ticket) {
        return redirectWithMessage(req, res, 'Ticket introuvable.', 'danger');
      }
      // Après la bascule : la caissière a vérifié la personne / la voiture et REMET le bon (fiche avec QR)
      const bon = await ticketsBons.bonDeTicket(ticket.id);
      if (bon) {
        if (ticket.statut !== STATUT.OUVERT) {
          return redirectWithMessage(req, res, 'Le bon de ce ticket a déjà été remis.', 'warning');
        }
        await ticket.update({ statut: STATUT.BON_REMIS, date_remise_bon: new Date(), id_user_remise: req.session.user.id });
        return res.redirect(`/tickets/${ticket.id}/bon?imprimer=1`);
      }
      let statut='LIVRE';
      let date_livraison=now();
      await ticket.update({ statut, date_livraison });
      return redirectWithMessage(req, res, 'Ticket mise à jour avec succès.', 'warning');
    }
     return redirectWithMessage(req, res, 'Erreur lors de la validation du ticket.', 'danger');
  } catch (err) {
    console.error('Erreur lors de la validation à jour du ticket :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la validationdu ticket.', 'danger');
  }
};

//  Suppression physique
exports.delete = async (req, res) => {
  const { id } = req.params;

  try {
    const ticket = await Ticket.findByPk(id);
    // Avec un bon : annulation (personne n'est venu) tant que rien n'est retiré ; le bon est annulé, la trace reste
    const annule = ticket && await sequelize.transaction(async t => {
      const bon = await ticketsBons.bonDeTicket(ticket.id, t, true);
      if (!bon) return false;
      ticketsBons.verifierModifiable(ticket, bon);
      await ticket.update({ statut: STATUT.ANNULE }, { transaction: t });
      await stockEau.annulerBon(bon.id, t);
      return true;
    });
    if (annule) return redirectWithMessage(req, res, `Ticket #${id} annulé (son bon d’enlèvement aussi).`, 'success');
    if (!ticket || ticket.statut != 'NON LIVRE') {
      return redirectWithMessage(req, res, 'Commande introuvable. ou livré', 'danger');
    }

    await ticket.destroy();
    return redirectWithMessage(req, res, `Ticket #${id} supprimée avec succès.`, 'success');
  } catch (err) {
    if (estErreurMetier(err)) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('Erreur lors de la suppression de la ticket :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la suppression du ticket.', 'danger');
  }
};


//  validation physique : le ticket devient une vente livrée
exports.vente = async (req, res) => {
  const { id } = req.params;

  // Date de paiement (= date de la vente) : obligatoire, au plus aujourd'hui
  const { date: date_vente, erreur: erreurDate } = datePaiement(req.body.date_paiement);
  if (erreurDate) return redirectWithMessage(req, res, erreurDate, 'danger');

  const t = await sequelize.transaction();

  try {
    const ticket = await Ticket.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!ticket) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Ticket introuvable.', 'danger');
    }
    if ([STATUT.VENDU, STATUT.ANNULE].includes(ticket.statut)) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Ce ticket est déjà vendu ou annulé.', 'danger');
    }

    // Avec un bon : vente du RETIRÉ (retours déduits), reste abandonné ; refusée si rien n'est retiré
    const bon = await ticketsBons.bonDeTicket(ticket.id, t, true);
    if (bon && bon.quantite_enlevee <= 0) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Rien n’a encore été retiré à l’usine pour ce ticket : la vente est impossible.', 'danger');
    }

    // Bonus clients F3 : le client paie le retiré, sans dépasser la quantité achetée ; ce qui est retiré au-delà est
    // le bonus réellement remis (gardé sur la vente). Sans bon : quantité du ticket, bonus du ticket.
    const quantite = bon ? Math.min(bon.quantite_enlevee, ticket.quantite) : ticket.quantite;
    const bonusRemis = bon ? Math.max(bon.quantite_enlevee - ticket.quantite, 0) : (ticket.bonus || 0);
    const prix_unitaire = PRIX_UNITAIRE_TICKET;
    const montantTotal = quantite * prix_unitaire;
    const id_client = ticket.id_client;
    const user = req.session?.user?.id;

    // Montant reçu obligatoire (0 si rien payé) ; s'il couvre tout, la vente est réglée (« total »)
    const recu = montantRecu(montantTotal, req.body.montant_recu);
    if (recu.erreur) {
      await t.rollback();
      return redirectWithMessage(req, res, recu.erreur, 'danger');
    }

    // Journée déjà clôturée par l'encaisseur : plus de paiement à cette date (sauf admin, voir services/caisse.js)
    const refus = await verifierJourneeNonCloturee({ user: req.session.user, date: date_vente, montant: recu.montant, transaction: t });
    if (refus) {
      await t.rollback();
      return redirectWithMessage(req, res, refus, 'danger');
    }

    // Livreur de la vente : « nom du chauffeur - marque de la voiture » (ce qui est renseigné)
    const livreur = [ticket.nom_chauffeur, ticket.marque_voiture]
      .map(v => String(v || '').trim())
      .filter(Boolean)
      .join(' - ')
      .slice(0, 100) || null;

    await ticket.update({ statut: 'VENTE EFFECTUEE' }, { transaction: t });

    const vente = await Vente.create(
      { type_vente: 'usine', quantite, bonus: bonusRemis, bonus_origine: 'ticket', prix_unitaire, montant: montantTotal, id_client, type_paiement: recu.type_paiement, date_vente, user, livreur },
      { transaction: t });

    // Toujours un paiement, même à 0 F (la vente reste comptée parmi les redevables)
    await Paiement.create({ id_vente: vente.id, montant: recu.montant, date: date_vente, id_user: user }, { transaction: t });

    if (bon) {
      // Les sachets sont sortis au scan de l'usine : rien ne bouge ici ; le reste non retiré est abandonné
      await stockEau.cloturerBon(bon.id, t);
    } else if (!STOCK.bonsActifs) {
      await enregistrerSortieSachet({
        quantite: quantite + bonusRemis,
        date: date_vente,
        motif: `Ticket #${ticket.id} validé (vente #${vente.id})`,
        id_vente: vente.id,
        createdBy: req.session?.user?.login || null
      }, t);
    }
    // (après la bascule, ticket sans bon : livré avant la bascule, ses sachets sont partis avant l'inventaire initial)

    await t.commit();

    return redirectWithMessage(req, res, ` vente enregistré avec succès.`, 'success');

  } catch (err) {
    await t.rollback();
    console.error('Erreur lors de la creation  de la vente :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la creation  de la vente.', 'danger');
  }
};


// ── GET /tickets/:id/bon : fiche du bon à remettre (QR) — impression et réimpression (Étape 3 F8) ──
exports.ficheBon = async (req, res) => {
  try {
    const ticket = await Ticket.findByPk(req.params.id, { include: [{ model: Client, attributes: ['nom', 'prenom'] }] });
    const bon = ticket && await ticketsBons.bonDeTicket(ticket.id);
    if (!ticket || !bon) return redirectWithMessage(req, res, 'Ticket ou bon introuvable.', 'danger');
    const remiseUser = ticket.id_user_remise ? await db.User.findByPk(ticket.id_user_remise, { attributes: ['nom', 'login'] }) : null;
    return res.render('tickets/bon', {
      ticket, bon,
      client: ticket.Client ? `${ticket.Client.nom} ${ticket.Client.prenom || ''}`.trim() : '-',
      remisPar: remiseUser ? remiseUser.nom || remiseUser.login : null,
      qr: stockEau.qrCodeSVG(bon.code),
      codeAffiche: stockEau.formaterCode(bon.code),
    });
  } catch (err) {
    console.error('[Tickets] ficheBon :', err);
    return redirectWithMessage(req, res, 'Erreur lors de l’affichage du bon.', 'danger');
  }
};
