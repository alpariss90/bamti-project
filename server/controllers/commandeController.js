const db = require('../models');
const {Commande, sequelize, Vente, Paiement} = db;
const Client = db.Client;
const { enregistrerSortieSachet } = require('./stockSachetController');
const { verifierJourneeNonCloturee } = require('../services/caisse');
const { montantRecu, datePaiement } = require('../services/premierPaiement');
const { ID_CLIENT_ANONYME } = require('../config/constantes');
const STOCK = require('../config/stock');
const stockEau = require('../services/stockEau');
const commandesBons = require('../services/commandesBons');
const commandesRevendeur = require('../services/commandesRevendeur');

// Stock d'eau d'une commande (Étape 3, fonctionnalité 2 ; règles dans services/commandesBons.js) :
//  - avant la bascule (bonsActifs: false) : les sachets sortent du stock à la validation, comme avant ;
//  - après : un bon à la création ; les sachets sortent au départ de la tournée ; la validation crée la vente du
//    LIVRÉ et clôture le bon. Une commande sans bon (créée avant la bascule) garde l'ancien fonctionnement.
const estErreurMetier = err => err instanceof commandesBons.ErreurCommande || err instanceof stockEau.ErreurStock
  || err instanceof commandesRevendeur.ErreurPrise;

// Commande prise en charge par un revendeur : ni modification, ni annulation, ni validation tant qu'elle n'est pas libérée
async function refuserSiPrise(idCommande, t) {
  const message = await commandesRevendeur.messageSiPrise(await Commande.findByPk(idCommande, { transaction: t, lock: t.LOCK.UPDATE }), t);
  if (message) throw new commandesRevendeur.ErreurPrise(message);
}

//  Fonction utilitaire pour rediriger avec message flash
function redirectWithMessage(req, res, msg, type = 'success', path = '/commandes/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

function redirectWithMessagevente(req, res, msg, type = 'success', path = '/ventes/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

//  Liste des commandes

exports.list = async (req, res) => {
  try {
    // Récupérer toutes les commandes et inclure les informations du client
    const commandes = await Commande.findAll({
      include: [
        {
          model: Client,      
          attributes: ['id', 'nom', 'prenom', 'telephone']  
        }
      ],
      order: [['date_commande', 'DESC']] // tri par date
    });

    // Livraison des commandes qui ont un bon (livré, feuille en cours, livreurs)
    const livraisons = await commandesBons.livraisonsDesCommandes(commandes.map(c => c.id));
    // Commandes livrées par les revendeurs (F3) : prise par qui, livrée par un revendeur + paiement, historique
    const revendeurs = await commandesRevendeur.infosDesCommandes(commandes);

    // Récupérer tous les clients pour le formulaire de sélection
    const clients = await Client.findAll({
      order: [['nom', 'ASC'], ['prenom', 'ASC']]
    });

    // Render la vue
    res.render('commandes/index', {
      commandes,
      clients,
      livraisons,
      revendeurs,
      formaterCode: stockEau.formaterCode,
      idClientAnonyme: ID_CLIENT_ANONYME,
      message: req.flash('message')[0] || null,
      pageTitle: 'Gestion des Commandes'
    });
  } catch (err) {
    console.error('Erreur lors du chargement des commandes :', err);
    return redirectWithMessage(req, res, 'Erreur serveur lors du chargement des commandes.', 'danger');
  }
};

// Téléphone à enregistrer sur la commande :
// saisi (obligatoire) pour le client Anonyme, copié depuis la fiche client sinon.
// Renvoie { telephone } ou { erreur }.
async function telephoneCommande(id_client, telephoneSaisi) {
  if (Number(id_client) === ID_CLIENT_ANONYME) {
    const telephone = String(telephoneSaisi || '').trim();
    if ((telephone.match(/\d/g) || []).length < 8) {
      return { erreur: 'Pour un client Anonyme, le téléphone est obligatoire (au moins 8 chiffres).' };
    }
    return { telephone: telephone.slice(0, 20) };
  }

  const client = await Client.findByPk(id_client, { attributes: ['telephone'] });
  if (!client) return { erreur: 'Client introuvable.' };
  return { telephone: client.telephone ? String(client.telephone).slice(0, 20) : null };
}

//  Créer ou modifier une commande
exports.createOrUpdate = async (req, res) => {
  const { id, id_client, quantite, prix_unitaire,date_commande } = req.body;

  // Validation de base
  if (!id_client || !quantite || !prix_unitaire  || !date_commande) {
    return redirectWithMessage(req, res, 'Tous les champs sont obligatoires.', 'danger');
  }



  try {
    const { telephone, erreur } = await telephoneCommande(id_client, req.body.telephone);
    if (erreur) {
      return redirectWithMessage(req, res, erreur, 'danger');
    }

    if (id) {
      //  Mise à jour (le statut n'est jamais modifié ici : seule la validation le change)
      const commande = await Commande.findByPk(id);
      if (!commande) {
        return redirectWithMessage(req, res, 'Commande introuvable.', 'danger');
      }

      // Avec un bon : seulement tant que rien n'est parti ; le bon suit la nouvelle quantité et le client
      await sequelize.transaction(async t => {
        await refuserSiPrise(commande.id, t);
        const bon = await commandesBons.bonDeCommande(commande.id, t, true);
        if (bon) {
          if (commande.statut !== 'en attente') throw new commandesBons.ErreurCommande('Cette commande est terminée ou annulée : elle ne peut plus être modifiée.');
          await commandesBons.verifierModifiable(bon, t);
        }
        await commande.update({
          id_client, quantite, date_commande, telephone,
          id_user_modification: req.session?.user?.id || null, date_modification: new Date(),
        }, { transaction: t });
        if (bon) {
          await stockEau.modifierQuantiteBon(bon.id, quantite, t);
          await bon.update({ id_client, beneficiaire: await commandesBons.nomClient(id_client, t) }, { transaction: t });
        }
      });
      return redirectWithMessage(req, res, 'Commande mise à jour avec succès.', 'warning');
    } else {
      //  Création (après la bascule : avec son bon d'enlèvement)
      const statut = 'en attente';
      let texteBon = '';
      await sequelize.transaction(async t => {
        const commande = await Commande.create({
          id_client, quantite, statut, prix_unitaire, date_commande, telephone,
          id_user_creation: req.session?.user?.id || null,
        }, { transaction: t });
        if (STOCK.bonsActifs) {
          const bon = await commandesBons.creerBonCommande(commande, req.session?.user?.id, t);
          texteBon = ` Bon d’enlèvement n° ${stockEau.formaterCode(bon.code)}.`;
        }
      });
      return redirectWithMessage(req, res, `Commande créée avec succès.${texteBon}`, 'success');
    }
  } catch (err) {
    if (estErreurMetier(err)) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('Erreur lors de la création/mise à jour de la commande :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la création ou modification de la commande.', 'danger');
  }
};

//  Suppression physique
exports.delete = async (req, res) => {
  const { id } = req.params;

  try {
    const commande = await Commande.findByPk(id);
    if (!commande) {
      return redirectWithMessage(req, res, 'Commande introuvable.', 'danger');
    }

    // Avec un bon : annulation (commande « annulée », bon annulé), seulement tant que rien n'est parti
    const annulee = await sequelize.transaction(async t => {
      await refuserSiPrise(commande.id, t);
      const bon = await commandesBons.bonDeCommande(commande.id, t, true);
      if (!bon) return false;
      if (commande.statut !== 'en attente') throw new commandesBons.ErreurCommande('Cette commande est déjà terminée ou annulée.');
      await commandesBons.verifierModifiable(bon, t);
      await commande.update({
        statut: 'annulée', id_user_annulation: req.session?.user?.id || null, date_annulation: new Date(),
      }, { transaction: t });
      await stockEau.annulerBon(bon.id, t);
      return true;
    });
    if (annulee) return redirectWithMessage(req, res, `Commande #${id} annulée (son bon d’enlèvement aussi).`, 'success');

    await commande.destroy();
    return redirectWithMessage(req, res, `Commande #${id} supprimée avec succès.`, 'success');
  } catch (err) {
    if (estErreurMetier(err)) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('Erreur lors de la suppression de la commande :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la suppression de la commande.', 'danger');
  }
};
 

//  Commandes du jour + en retard
exports.jour = async (req, res) => {
  try {
    const { Op } = require('sequelize');
    const aujourdhui = new Date();
    aujourdhui.setHours(0, 0, 0, 0);
    const demain = new Date(aujourdhui);
    demain.setDate(demain.getDate() + 1);

    const duJour = await Commande.findAll({
      where: {
        date_commande: { [Op.gte]: aujourdhui, [Op.lt]: demain },
        statut: { [Op.ne]: 'livrée' }
      },
      include: [{ model: Client, attributes: ['id', 'nom', 'prenom', 'telephone'] }],
      order: [['date_commande', 'ASC']]
    });

    const enRetard = await Commande.findAll({
      where: {
        date_commande: { [Op.lt]: aujourdhui },
        statut: 'en attente'
      },
      include: [{ model: Client, attributes: ['id', 'nom', 'prenom', 'telephone'] }],
      order: [['date_commande', 'ASC']]
    });

    // Après la bascule : bon de chaque commande (reste à livrer, feuille en cours) et feuilles de tournée du jour
    const bonsActifs = STOCK.bonsActifs;
    const livraisons = bonsActifs ? await commandesBons.livraisonsDesCommandes([...duJour, ...enRetard].map(c => c.id)) : {};
    const feuilles = bonsActifs ? await require('./tourneeController').feuillesDuJour('commande') : [];
    const revendeurs = await commandesRevendeur.infosDesCommandes([...duJour, ...enRetard]);

    res.render('commandes/jour', {
      duJour,
      enRetard,
      aujourdhui,
      bonsActifs,
      livraisons,
      revendeurs,
      feuilles,
      formaterCode: stockEau.formaterCode,
      // Bonus clients F4 : saisi par ligne à la création de la feuille (seuil, plafond, jamais pour « Anonyme »)
      regleBonus: require('../services/bonus'),
      message: req.flash('message')[0] || null,
      pageTitle: 'Commandes du jour'
    });
  } catch (err) {
    console.error('Erreur chargement commandes du jour :', err);
    return redirectWithMessage(req, res, 'Erreur serveur.', 'danger');
  }
};

//  validation physique : la commande passe à « livrée » et une vente est créée
exports.valider = async (req, res) => {
  const { id } = req.params;
  const livreurSaisi = String(req.body.livreur || '').trim().slice(0, 100);
  const observation_livraison = String(req.body.observation_livraison || '').trim().slice(0, 255) || null;

  // Date de paiement (= date de la vente) : obligatoire, au plus aujourd'hui
  const { date: date_vente, erreur: erreurDate } = datePaiement(req.body.date_paiement);
  if (erreurDate) return redirectWithMessage(req, res, erreurDate, 'danger');

  const t = await sequelize.transaction();

  try {
    const commande = await Commande.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!commande) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Commande introuvable.', 'danger');
    }
    if (commande.statut !== 'en attente') {
      await t.rollback();
      return redirectWithMessage(req, res, 'Cette commande est déjà terminée ou annulée.', 'danger');
    }

    const messagePrise = await commandesRevendeur.messageSiPrise(commande, t);
    if (messagePrise) {
      await t.rollback();
      return redirectWithMessage(req, res, messagePrise, 'danger');
    }

    // Avec un bon : vente du LIVRÉ, livreur des tournées ; le reste non livré est abandonné (bon clôturé)
    const bon = await commandesBons.bonDeCommande(commande.id, t, true);
    let livraison = null;
    if (bon) {
      try {
        livraison = await commandesBons.verifierValidable(bon, t);
      } catch (e) {
        await t.rollback();
        if (estErreurMetier(e)) return redirectWithMessage(req, res, e.message, 'danger');
        throw e;
      }
    }
    const livreur = (livraison ? livraison.livreur || livreurSaisi || 'Retrait à l’usine' : livreurSaisi).slice(0, 100);
    if (!livreur) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Le nom du livreur est obligatoire pour valider la commande.', 'danger');
    }

    // Bonus clients F4 : les sachets offerts sont sortis avec la tournée mais ne sont pas payés
    const bonus = livraison ? livraison.bonus : 0;
    const quantite = livraison ? livraison.livre - bonus : commande.quantite;
    const prix_unitaire = commande.prix_unitaire;
    const montantTotal = quantite * prix_unitaire;
    const id_client = commande.id_client;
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

    // Client Anonyme : on garde son numéro dans l'observation de la vente (le livreur a sa propre colonne)
    const observation = Number(id_client) === ID_CLIENT_ANONYME && commande.telephone
      ? `Tél : ${commande.telephone}`
      : null;

    await commande.update({ statut: 'livrée', livreur, observation_livraison }, { transaction: t });

    const vente = await Vente.create(
      { type_vente: 'livrer', quantite, bonus, bonus_origine: 'commande', prix_unitaire, montant: montantTotal, id_client, type_paiement: recu.type_paiement, date_vente, user, observation, livreur },
      { transaction: t });

    // Toujours un paiement, même à 0 F (la vente reste comptée parmi les redevables)
    await Paiement.create({ id_vente: vente.id, montant: recu.montant, date: date_vente, id_user: user }, { transaction: t });

    if (bon) {
      // Les sachets sont sortis au départ des tournées : rien ne bouge ici ; le reste non livré est abandonné
      await stockEau.cloturerBon(bon.id, t);
    } else {
      await enregistrerSortieSachet({
        quantite,
        date: date_vente,
        motif: `Commande #${commande.id} validée (vente #${vente.id})`,
        id_vente: vente.id,
        createdBy: req.session?.user?.login || null
      }, t);
    }

    await t.commit();

    const detail = (bon && quantite < commande.quantite
      ? ` ${quantite} sachet(s) livré(s) sur ${commande.quantite} : le reste est abandonné.`
      : '') + (bonus ? ` Bonus offert : ${bonus} sachet(s).` : '');
    return redirectWithMessagevente(req, res, `Commande #${id} validé et vente enregistré avec succès.${detail}`, 'success');

  } catch (err) {
    await t.rollback();
    console.error('Erreur lors de la validation de la commande :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la validation de la commande.', 'danger');
  }
};

// ── POST /commandes/liberer/:id : libérer une prise en charge par un revendeur (admin, gestionnaire ; motif) ──
exports.liberer = async (req, res) => {
  try {
    await commandesRevendeur.liberer({ id_commande: req.params.id, motif: req.body.motif, id_user: req.session.user.id });
    return redirectWithMessage(req, res, `Commande #${req.params.id} libérée : elle peut partir dans une tournée ou être prise par un autre revendeur.`, 'success', req.body.retour === 'jour' ? '/commandes/jour' : '/commandes/index');
  } catch (err) {
    if (err instanceof commandesRevendeur.ErreurPrise) return redirectWithMessage(req, res, err.message, 'danger', req.body.retour === 'jour' ? '/commandes/jour' : '/commandes/index');
    console.error('Erreur lors de la libération de la commande :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la libération de la commande.', 'danger');
  }
};
