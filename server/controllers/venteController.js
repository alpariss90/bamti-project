const db = require('../models');
const { Vente, User, Paiement, Client, BonEnlevement, Reservation, StockSachetSortie, sequelize } = db;
const { Op } = require('sequelize');
const { aujourdhui } = require('../services/rapport/periode'); // date du jour à Niamey ('AAAA-MM-JJ')
const { enregistrerSortieSachet, enregistrerEntreeSachet } = require('./stockSachetController');
const { verifierJourneeNonCloturee } = require('../services/caisse');
const { montantRecu } = require('../services/premierPaiement');
const stockEau = require('../services/stockEau');
const STOCK = require('../config/stock');
const { peut } = require('../middleware/autorise');
const { lireBonus, SEUIL_BONUS } = require('../services/bonus');
const { ID_CLIENT_ANONYME } = require('../config/constantes');

// Champ « Bonus » des formulaires de vente (public/js/bonus.js)
const REGLE_BONUS = { seuil: SEUIL_BONUS, anonyme: ID_CLIENT_ANONYME };

// Après une vente : bon d'enlèvement (stock réel, config/stock.js) ou, avant la bascule, sortie de stock immédiate.
// Les ventes « usine » et « livrer » ont toutes un bon : les sachets quittent l'usine dans les deux cas.
// Retourne le texte à ajouter au message de confirmation (numéro du bon), vide sans bon.
// Bonus (services/bonus.js) : le bon (ou la sortie) porte quantité + bonus ; le montant reste sur la quantité seule.
async function sortieOuBonVente(vente, req, t) {
  const aSortir = Number(vente.quantite) + Number(vente.bonus || 0); // la quantité peut arriver en texte (formulaire)
  if (!STOCK.bonsActifs) {
    await enregistrerSortieSachet({
      quantite: aSortir,
      date: vente.date_vente,
      motif: `Vente #${vente.id}`,
      id_vente: vente.id,
      createdBy: req.session?.user?.login || null
    }, t);
    return '';
  }

  const client = await Client.findByPk(vente.id_client, { transaction: t });
  const bon = await stockEau.creerBon({
    origine_type: 'vente',
    origine_id: vente.id,
    id_client: vente.id_client,
    beneficiaire: client ? [client.nom, client.prenom].filter(Boolean).join(' ') : null,
    quantite: Number(vente.quantite),
    bonus: Number(vente.bonus || 0),
    date: aujourdhui(),
    id_user: req.session.user.id
  }, t);
  return ` Bon d’enlèvement n° ${stockEau.formaterCode(bon.code)}.`;
}

// Bon d'enlèvement de chaque vente affichée (reçu : QR + code), en une seule requête : { id_vente: bon }
async function bonsParVente(idsVentes) {
  if (!idsVentes.length) return {};
  const bons = await BonEnlevement.findAll({
    where: { origine_type: 'vente', origine_id: { [Op.in]: idsVentes } },
    attributes: ['origine_id', 'code', 'quantite_due', 'quantite_enlevee', 'statut'],
    raw: true
  });
  return Object.fromEntries(bons.map(b => [b.origine_id, {
    code: b.code,
    quantite_due: b.quantite_due,
    quantite_enlevee: b.quantite_enlevee,
    statut: b.statut
  }]));
}

// Ventes de la page + montants + bon (null si la vente n'en a pas : ancien système)
async function ventesAvecMontantsEtBon(ventes) {
  const ids = ventes.map(v => v.id);
  const bons = await bonsParVente(ids);
  const deRevendeur = await ventesDeRevendeur(ids);
  return ventes.map(v => {
    const montantTotal = v.quantite * v.prix_unitaire;
    const montantPayes = v.Paiements?.reduce((s, p) => s + p.montant, 0) || 0;
    const reste = v.type_paiement === 'total' ? 0 : montantTotal - montantPayes;
    return { ...v.toJSON(), montantTotal, montantPayes, reste, bon: bons[v.id] || null, revendeur: deRevendeur.has(v.id) };
  });
}

// Ventes d'un revendeur (décision du 2026-12-29) : venues du téléphone (ventes_tmp.id_vente_officielle) ou
// enregistrées au nom d'un compte revendeur. Elles ne s'annulent jamais : leurs sachets sont partis avec le
// revendeur (bon de son chargement, pas de bon propre), l'annulation remettrait des sachets fictifs en stock.
async function ventesDeRevendeur(ids, transaction) {
  if (!ids.length) return new Set();
  const lignes = await sequelize.query(`
    SELECT v.id FROM ventes v
    LEFT JOIN users u ON u.id = v.user
    WHERE v.id IN (:ids)
      AND (u.profil = 'revendeur' OR EXISTS (SELECT 1 FROM ventes_tmp vt WHERE vt.id_vente_officielle = v.id))`,
  { replacements: { ids }, type: sequelize.QueryTypes.SELECT, transaction });
  return new Set(lignes.map(l => l.id));
}

const MESSAGE_VENTE_REVENDEUR = 'Vente d’un revendeur : les sachets sont déjà partis avec lui, cette vente ne peut pas être annulée.';

// Confirmation d'une vente : avec un bon, le message propose d'imprimer tout de suite le reçu (QR du bon)
function confirmerVente(req, res, vente, texteBon, path) {
  req.flash('message', { text: `Vente ajoutée avec succès.${texteBon}`, type: 'success', idVente: texteBon ? vente.id : null });
  return res.redirect(path);
}

// ── GET /ventes/bon-qr/:code : image du QR code d'un bon (reçu de vente) ──────────
exports.bonQr = (req, res) => {
  if (!stockEau.codeBonValide(req.params.code)) return res.status(404).send('Code de bon invalide.');
  res.set('Cache-Control', 'private, max-age=86400');
  return res.type('image/svg+xml').send(stockEau.qrCodeSVG(req.params.code));
};

// Fonction utilitaire pour rediriger avec message
function redirectWithMessage(req, res, msg, type = 'success', path = '/ventes/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}


function redirectWithMessageCaissier(req, res, msg, type = 'success', path = '/ventes/index/caissier') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

// Construit la liste des numéros de page à afficher, avec '...' pour les trous
function buildPageWindow(current, total, delta = 2) {
  const withDots = [];
  let last = 0;
  for (let i = 1; i <= total; i++) {
    if (i === 1 || i === total || (i >= current - delta && i <= current + delta)) {
      if (last && i - last > 1) withDots.push('...');
      withDots.push(i);
      last = i;
    }
  }
  return withDots;
}

const VENTES_PAGE_SIZE = 15;

// Liste des ventes
exports.list = async (req, res) => {
  try {
    const currentPage = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const q = (req.query.q || '').trim();
    const date = (req.query.date || '').trim();

    const where = {};
    if (date) where.date_vente = date;

    // Recherche (2026-12-29) : chaque mot tapé doit se trouver dans le nom OU le prénom du client.
    // « Moussa », « Ali », « Moussa Ali » ou « Ali Moussa » trouvent tous Ali Moussa ; le début d'un mot suffit.
    const clientInclude = { model: Client, attributes: ['id', 'nom', 'prenom'] };
    const mots = q.split(/\s+/).filter(Boolean).slice(0, 5);
    if (mots.length) {
      const echapper = m => m.replace(/[\\%_]/g, c => `\\${c}`);
      clientInclude.where = {
        [Op.and]: mots.map(m => ({
          [Op.or]: [
            { nom: { [Op.like]: `%${echapper(m)}%` } },
            { prenom: { [Op.like]: `%${echapper(m)}%` } },
          ],
        })),
      };
    }

    const { rows: ventes, count: totalCount } = await Vente.findAndCountAll({
      where,
      include: [
        clientInclude,
        { model: Paiement, attributes: ['id', 'montant', 'date'] }
      ],
      order: [['createdAt', 'DESC']],
      limit: VENTES_PAGE_SIZE,
      offset: (currentPage - 1) * VENTES_PAGE_SIZE,
      distinct: true,
    });

    const ventesData = await ventesAvecMontantsEtBon(ventes);

    const clients = await Client.findAll({ attributes: ['id', 'nom', 'prenom'], order: [['nom', 'ASC']]});

    const totalPages = Math.max(Math.ceil(totalCount / VENTES_PAGE_SIZE), 1);

    res.render('ventes/index', {
      ventes: ventesData,
      clients,
      message: req.flash('message')[0] || null,
      pageTitle: 'Gestion des ventes',
      currentPage,
      totalPages,
      totalCount,
      pageNumbers: buildPageWindow(currentPage, totalPages),
      searchQuery: q,
      searchDate: date,
      regleBonus: REGLE_BONUS,
    });
  } catch (err) {
    console.error(err);
    redirectWithMessage(req, res, 'Erreur serveur lors du chargement des ventes.', 'danger');
  }
};

// Liste caissier
exports.caissier = async (req, res) => {
  try {
    const ventes = await Vente.findAll({  where: { user: req.session.user.id},
      include: [
        { model: Client, attributes: ['id', 'nom', 'prenom'] },
        { model: Paiement, attributes: ['id', 'montant', 'date'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const ventesData = await ventesAvecMontantsEtBon(ventes);

    const today = new Date();
today.setHours(0, 0, 0, 0); // Set to beginning of today

    const montantJour = ventesData
  .filter(v => {
    const saleDate = new Date(v.createdAt);
    return saleDate >= today;
  })
  .reduce((total, v) => total + v.montantTotal, 0);

//console.log(`Total sales for today: ${montantJour}`);

    const clients = await Client.findAll({ attributes: ['id', 'nom', 'prenom'], order: [['nom', 'ASC']]});

    res.render('ventes/caissier', { ventes: ventesData, clients, montantJour, message: req.flash('message')[0] || null, pageTitle: 'Gestion des ventes', regleBonus: REGLE_BONUS });
  } catch (err) {
    console.error(err);
    redirectWithMessage(req, res, 'Erreur serveur lors du chargement des ventes.', 'danger');
  } 
};

//redevable
exports.redevable = async (req, res) => {
  try {
    const ventes = await Vente.findAll({
      include: [
        { model: Client, attributes: ['id', 'nom', 'prenom'] },
        { model: Paiement, attributes: ['id', 'montant', 'date'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const ventesData = ventes.map(v => {
      const montantTotal = v.quantite * v.prix_unitaire;
      const montantPayes = v.Paiements?.reduce((s, p) => s + p.montant, 0) || 0;
      const reste = v.type_paiement === 'total' ? 0 : montantTotal - montantPayes;
      return { ...v.toJSON(), montantTotal, montantPayes, reste };
    }).filter(v => v.reste > 0);

    const clients = await Client.findAll({ attributes: ['id', 'nom', 'prenom'], order: [['nom', 'ASC']]});

    res.render('ventes/redevable', { ventes: ventesData, clients, dateDuJour: aujourdhui(), message: req.flash('message')[0] || null, pageTitle: 'Gestion des redevable' });
  } catch (err) {
    console.error(err);
    redirectWithMessage(req, res, 'Erreur serveur lors du chargement des ventes.', 'danger');
  } 
};



//redevableprint
exports.redevableprint = async (req, res) => {
  try {
    const ventes = await Vente.findAll({
      include: [
        { model: Client, attributes: ['id', 'nom', 'prenom'] },
        { model: Paiement, attributes: ['id', 'montant', 'date'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const ventesData = ventes.map(v => {
      const montantTotal = v.quantite * v.prix_unitaire;
      const montantPayes = v.Paiements?.reduce((s, p) => s + p.montant, 0) || 0;
      const reste = v.type_paiement === 'total' ? 0 : montantTotal - montantPayes;
      return { ...v.toJSON(), montantTotal, montantPayes, reste };
    }).filter(v => v.reste > 0);

    const clients = await Client.findAll({ attributes: ['id', 'nom', 'prenom'], order: [['nom', 'ASC']]});

    res.render('ventes/redevableprint', { ventes: ventesData, clients, message: req.flash('message')[0] || null, pageTitle: 'Gestion des redevable' });
  } catch (err) {
    console.error(err);
    redirectWithMessage(req, res, 'Erreur serveur lors du chargement des ventes.', 'danger');
  } 
};

// Livreur d'une vente : obligatoire si livrée, toujours vide si usine.
// Renvoie { livreur } ou { erreur }.
function livreurVente(type_vente, livreurSaisi) {
  // « carte » (chargement d'une carte client) se fait seulement depuis « Lire une carte » (Étape 4 F7)
  if (type_vente !== 'livrer' && type_vente !== 'usine') return { erreur: 'Type de vente inconnu (livrée ou usine).' };
  if (type_vente !== 'livrer') return { livreur: null };
  const livreur = String(livreurSaisi || '').trim().slice(0, 100);
  if (!livreur) return { erreur: 'Le nom du livreur est obligatoire pour une vente livrée.' };
  return { livreur };
}

// Créer ou mettre à jour une vente
exports.createOrUpdate = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { id, type_vente, quantite, prix_unitaire, type_paiement, date_vente, montant_paye, id_client } = req.body;

    if (!id_client || !type_vente || !quantite || !prix_unitaire || !type_paiement || !date_vente) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Tous les champs sont obligatoires.', 'danger');
    }

    if (String(date_vente).slice(0, 10) > aujourdhui()) {
      await t.rollback();
      return redirectWithMessage(req, res, 'La date de vente ne peut pas être dans le futur.', 'danger');
    }

    const { livreur, erreur: erreurLivreur } = livreurVente(type_vente, req.body.livreur);
    if (erreurLivreur) {
      await t.rollback();
      return redirectWithMessage(req, res, erreurLivreur, 'danger');
    }

    const { bonus, erreur: erreurBonus } = lireBonus({ quantite, bonus: req.body.bonus, id_client });
    if (erreurBonus) {
      await t.rollback();
      return redirectWithMessage(req, res, erreurBonus, 'danger');
    }

    const montantTotal = quantite * prix_unitaire;

    //console.log(res.locals.currentUser.id+"+++++++++++++++++++++++++++++++");
    //console.log(req.session.user.id+"+++++++++++++++++++++++++++++++");
    

    if (!id) {
      // Vente échelonnée : montant reçu obligatoire (0 si rien payé) ; s'il couvre tout, la vente passe en « total »
      let typePaiement = type_paiement;
      let montantEncaisse = montantTotal;
      if (type_paiement === 'echellonner') {
        const recu = montantRecu(montantTotal, montant_paye);
        if (recu.erreur) {
          await t.rollback();
          return redirectWithMessage(req, res, recu.erreur, 'danger');
        }
        typePaiement = recu.type_paiement;
        montantEncaisse = recu.montant;
      }

      // Journée déjà clôturée par l'encaisseur : plus de paiement à cette date (sauf admin, voir services/caisse.js)
      const refus = await verifierJourneeNonCloturee({ user: req.session.user, date: date_vente, montant: montantEncaisse, transaction: t });
      if (refus) {
        await t.rollback();
        return redirectWithMessage(req, res, refus, 'danger');
      }

      const vente = await Vente.create(
        { type_vente, quantite, bonus, bonus_origine: 'vente', prix_unitaire, montant: montantTotal, id_client, type_paiement: typePaiement, date_vente, livreur, user: req.session.user.id },
        { transaction: t }
      );

      // Toujours un paiement, même à 0 F pour une vente échelonnée sans première tranche (comptée parmi les redevables)
      await Paiement.create({ id_vente: vente.id, montant: montantEncaisse, date: date_vente, id_user: req.session.user.id }, { transaction: t });

      const texteBon = await sortieOuBonVente(vente, req, t);

      await t.commit();
      return confirmerVente(req, res, vente, texteBon, '/ventes/index');
    } else {
      // Modification désactivée : une vente n'est jamais modifiée, seulement annulée.
      // Aucune vue ne renseigne le champ "id" ; la modification n'ajustait pas le stock d'eau.
      /*
      const vente = await Vente.findByPk(id);
      if (!vente) {
        await t.rollback();
        return redirectWithMessage(req, res, 'Vente introuvable.', 'danger');
      }

      await vente.update({ type_vente, quantite, prix_unitaire, montant: montantTotal, id_client, type_paiement, date_vente, livreur }, { transaction: t });
      await t.commit();

      return redirectWithMessage(req, res, 'Vente mise à jour avec succès.', 'warning');
      */
      await t.rollback();
      return redirectWithMessage(req, res, 'La modification d’une vente n’est pas autorisée. Utilisez l’annulation.', 'danger');
    }
  } catch (err) {
    console.error(err);
    await t.rollback();
    return redirectWithMessage(req, res, 'Erreur lors de l’enregistrement de la vente.', 'danger');
  }
};



exports.createOrUpdateCaissier = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { id, type_vente, quantite, prix_unitaire, type_paiement, montant_paye, id_client } = req.body;

    if (!id_client || !type_vente || !quantite || !prix_unitaire || !type_paiement ) {
      await t.rollback();
      return redirectWithMessageCaissier(req, res, 'Tous les champs sont obligatoires.', 'danger');
    }

    const { livreur, erreur: erreurLivreur } = livreurVente(type_vente, req.body.livreur);
    if (erreurLivreur) {
      await t.rollback();
      return redirectWithMessageCaissier(req, res, erreurLivreur, 'danger');
    }

    const { bonus, erreur: erreurBonus } = lireBonus({ quantite, bonus: req.body.bonus, id_client });
    if (erreurBonus) {
      await t.rollback();
      return redirectWithMessageCaissier(req, res, erreurBonus, 'danger');
    }

    const montantTotal = quantite * prix_unitaire;
    const date_vente = new Date();
    date_vente.setHours(0, 0, 0, 0);

    //console.log(res.locals.currentUser.id+"+++++++++++++++++++++++++++++++");
    //console.log(req.session.user.id+"+++++++++++++++++++++++++++++++");
    

    if (!id) {
      // Journée déjà clôturée par l'encaisseur : plus de paiement à cette date (sauf admin, voir services/caisse.js)
      const montantEncaisse = type_paiement === 'total' ? montantTotal : (Number(montant_paye) || 0);
      const refus = await verifierJourneeNonCloturee({ user: req.session.user, date: date_vente, montant: montantEncaisse, transaction: t });
      if (refus) {
        await t.rollback();
        return redirectWithMessageCaissier(req, res, refus, 'danger');
      }

      const vente = await Vente.create(
        { type_vente, quantite, bonus, bonus_origine: 'vente', prix_unitaire, montant: montantTotal, id_client, type_paiement, date_vente, livreur, user: req.session.user.id },
        { transaction: t }
      );

      if (type_paiement === 'total') {
        await Paiement.create({ id_vente: vente.id, montant: montantTotal, date: date_vente, id_user: req.session.user.id }, { transaction: t });
      } else if (type_paiement === 'echellonner' && montant_paye > 0) {
        await Paiement.create({ id_vente: vente.id, montant: montant_paye, date: date_vente, id_user: req.session.user.id }, { transaction: t });
      }

      const texteBon = await sortieOuBonVente(vente, req, t);

      await t.commit();
      return confirmerVente(req, res, vente, texteBon, '/ventes/index/caissier');
    } else {
      // Modification désactivée : une vente n'est jamais modifiée, seulement annulée.
      // Aucune vue ne renseigne le champ "id" ; la modification n'ajustait pas le stock d'eau.
      /*
      const vente = await Vente.findByPk(id);
      if (!vente) {
        await t.rollback();
        return redirectWithMessageCaissier(req, res, 'Vente introuvable.', 'danger');
      }

      await vente.update({ type_vente, quantite, prix_unitaire, montant: montantTotal, id_client, type_paiement, date_vente, livreur }, { transaction: t });
      await t.commit();

      return redirectWithMessageCaissier(req, res, 'Vente mise à jour avec succès.', 'warning');
      */
      await t.rollback();
      return redirectWithMessageCaissier(req, res, 'La modification d’une vente n’est pas autorisée. Utilisez l’annulation.', 'danger');
    }
  } catch (err) {
    console.error(err);
    await t.rollback();
    return redirectWithMessageCaissier(req, res, 'Erreur lors de l’enregistrement de la vente.', 'danger');
  }
};

// Supprimer une vente — désactivé : une vente n'est jamais supprimée, seulement annulée (voir exports.annuler).
// La suppression ne restituait pas le stock d'eau. Route commentée dans routes/vente.js.
/*
exports.delete = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { id } = req.params;
    const vente = await Vente.findByPk(id);
    if (!vente) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Vente introuvable.', 'danger');
    }

    await Paiement.destroy({ where: { id_vente: id }, transaction: t });
    await vente.destroy({ transaction: t });
    await t.commit();

    return redirectWithMessage(req, res, `Vente supprimée avec succès.`, 'success');
  } catch (err) {
    console.error(err);
    await t.rollback();
    return redirectWithMessage(req, res, 'Erreur lors de la suppression de la vente.', 'danger');
  }
};
*/


exports.annuler = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { id } = req.params;
    const vente = await Vente.findByPk(id);


    if (!vente) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Vente introuvable.', 'danger');
    }
    if (vente.type_vente === 'carte') {
      await t.rollback();
      return redirectWithMessage(req, res, 'Ceci est un chargement de carte client : il ne s’annule pas depuis la page des ventes.', 'danger');
    }
    if ((await ventesDeRevendeur([vente.id], t)).size) {
      await t.rollback();
      return redirectWithMessage(req, res, MESSAGE_VENTE_REVENDEUR, 'danger');
    }

    // Stock réel : une vente dont des sachets sont déjà sortis ne s'annule pas (sinon sachets partis
    // sans vente ni argent) : il faut d'abord enregistrer le retour des sachets sur le bon.
    // Vente d'une réservation : son bon (s'il y en a un) est rattaché à la réservation
    const reservation = await Reservation.findOne({ where: { id_vente: vente.id }, transaction: t });
    const bon = await BonEnlevement.findOne({
      where: reservation
        ? { origine_type: 'reservation', origine_id: reservation.id }
        : { origine_type: 'vente', origine_id: vente.id },
      transaction: t,
      lock: t.LOCK.UPDATE
    });
    if (bon && bon.statut !== 'annule' && bon.quantite_enlevee > 0) {
      await t.rollback();
      return redirectWithMessage(req, res,
        `Annulation impossible : ${bon.quantite_enlevee} sachet(s) déjà retiré(s) sur le bon n° ${stockEau.formaterCode(bon.code)}. Enregistrez d’abord le retour des sachets.`,
        'danger');
    }

      const query = `
            INSERT INTO ventes_annuler 
            (id, type_vente, quantite, bonus, observation, type_paiement, montant, prix_unitaire, date_vente, id_client, user, livreur, id_sortie, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
        `;
        
        const observation = req.body.observation?.trim() || 'Annulée sans observation';

        const values = [
          id,
            vente.type_vente,
            vente.quantite,
            vente.bonus || 0,
            observation,
            vente.type_paiement,
            vente.montant,
            vente.prix_unitaire,
            vente.date_vente,
            vente.id_client,
            req.session.user.id,
            vente.livreur || null,
            vente.id_sortie || null,
        ];

        // Exécuter l'insertion
        const [result] = await sequelize.query(query, {
            replacements: values,
            transaction: t,
            type: sequelize.QueryTypes.INSERT
        });




    if (vente.id_sortie) {
      // Vente de la répartition d'une sortie chauffeur : pas de bon, ses sachets sont partis avec le chauffeur
      // (bon de la sortie) : rien ne rentre en stock, le manque du chauffeur est recalculé après la suppression.
    } else if (bon) {
      // Vente avec bon (stock réel) : aucun sachet n'est sorti, le bon cesse simplement d'être retirable
      await stockEau.annulerBon(bon.id, t);
    } else if (reservation) {
      // Réservation de l'ancien système : ses sachets ne sortent qu'à la livraison.
      // On restitue seulement ce qui est réellement sorti (rien si elle n'a pas encore été livrée).
      const sorti = (await StockSachetSortie.sum('quantite', { where: { id_vente: vente.id }, transaction: t })) || 0;
      await enregistrerEntreeSachet({
        quantite: sorti,
        date: aujourdhui(),
        observation: `Restitution suite à annulation de la vente #${vente.id} (réservation #${reservation.id})`,
        createdBy: req.session?.user?.login || null
      }, t);
    } else {
      // Vente de l'ancien système : ses sachets (bonus compris) étaient sortis du stock à la vente, on les restitue
      await enregistrerEntreeSachet({
        quantite: Number(vente.quantite) + Number(vente.bonus || 0),
        date: aujourdhui(),
        observation: `Restitution suite à annulation de la vente #${vente.id}`,
        createdBy: req.session?.user?.login || null
      }, t);
    }

    await Paiement.destroy({ where: { id_vente: id }, transaction: t });
    await vente.destroy({ transaction: t });
    if (vente.id_sortie) await require('../services/sortiesChauffeur').recalculerRepartition(vente.id_sortie, t);


    await t.commit();

    return redirectWithMessage(req, res, `Vente annuller avec succès.`, 'success');
  } catch (err) {
    console.error(err);
    await t.rollback();
    return redirectWithMessage(req, res, 'Erreur lors de la annulation de la vente.', 'danger');
  }
};

// Liste des ventes annulées
exports.annulees = async (req, res) => {
  try {
    const [rows] = await sequelize.query(`
      SELECT va.id, va.type_vente, va.quantite, va.bonus, va.observation,
             va.type_paiement, va.montant, va.prix_unitaire,
             va.date_vente, va.createdAt, va.user,
             c.nom AS client_nom, c.prenom AS client_prenom
      FROM ventes_annuler va
      LEFT JOIN clients c ON c.id = va.id_client
      ORDER BY va.createdAt DESC
    `);
    res.render('ventes/annulees', {
      ventes: rows,
      pageTitle: 'Ventes annulées',
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Vente] annulees :', err);
    redirectWithMessage(req, res, 'Erreur lors du chargement des ventes annulées.', 'danger');
  }
};

// Ajouter un versement
// Versement sur une vente non soldée — seulement depuis les redevables (décision du 2026-12-29) :
// liste des redevables (retour 'redevable', par défaut) ou détail de la vente (retour 'detail').
// Après l'enregistrement (ou un refus), on revient au même endroit : plusieurs versements à la suite.
exports.ajouterVersement = async (req, res) => {
  const { id_vente, date, observation } = req.body;
  const montant = Number(String(req.body.montant ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
  const retour = req.body.retour === 'detail' && id_vente
    ? `/ventes/versements/vente/${encodeURIComponent(id_vente)}?retour=redevable`
    : '/ventes/redevable';
  const t = await sequelize.transaction();
  try {
    if (!id_vente || !date || !(montant > 0)) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Tapez un montant et une date de versement.', 'danger', retour);
    }

    const vente = await Vente.findByPk(id_vente, { transaction: t, lock: t.LOCK.UPDATE });
    if (!vente) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Vente introuvable.', 'danger', '/ventes/redevable');
    }

    const montantTotal = vente.quantite * vente.prix_unitaire;
    const montantPayes = (await Paiement.sum('montant', { where: { id_vente: vente.id }, transaction: t })) || 0;
    const reste = montantTotal - montantPayes;
    const fmt = n => Number(n).toLocaleString('fr-FR').replace(/[\u00a0\u202f]/g, ' ');

    if (vente.type_paiement === 'total' || reste <= 0.01) {
      await t.rollback();
      return redirectWithMessage(req, res, 'Vente déjà payée.', 'warning', retour);
    }

    if (montant > reste + 0.01) {
      await t.rollback();
      return redirectWithMessage(req, res, `Le montant dépasse le reste à payer (${fmt(reste)} F).`, 'warning', retour);
    }

    const refus = await verifierJourneeNonCloturee({ user: req.session.user, date, montant, transaction: t });
    if (refus) {
      await t.rollback();
      return redirectWithMessage(req, res, refus, 'danger', retour);
    }

    await Paiement.create(
      { id_vente, montant, date, observation: observation?.trim() || null, id_user: req.session.user.id }, // id_user : qui a encaissé
      { transaction: t }
    );

    await t.commit();
    const client = await Client.findByPk(vente.id_client, { attributes: ['nom', 'prenom'] });
    const nom = client ? `${client.nom} ${client.prenom || ''}`.trim() : 'le client';
    const solde = montant >= reste - 0.01 ? ' La vente est soldée.' : ` Reste : ${fmt(reste - montant)} F.`;
    return redirectWithMessage(req, res, `Versement de ${fmt(montant)} F enregistré pour ${nom}.${solde}`, 'success', retour);
  } catch (err) {
    console.error(err);
    await t.rollback();
    return redirectWithMessage(req, res, 'Erreur lors de l’ajout du versement.', 'danger', retour);
  }
};

// Détail d'UNE vente et de ses versements (décision du 2026-12-29 : « Détails » ne montre que la ligne cliquée).
// retour : 'redevable' (défaut), 'ventes' ou 'caissier' — page où ramène le bouton « Retour ».
const RETOURS_DETAIL = {
  redevable: { href: '/ventes/redevable', libelle: 'Retour aux redevables' },
  ventes: { href: '/ventes/index', libelle: 'Retour aux ventes' },
  caissier: { href: '/ventes/index/caissier', libelle: 'Retour aux ventes' },
};
exports.versementsVente = async (req, res) => {
  try {
    const vente = await Vente.findByPk(req.params.id, {
      include: [
        { model: Client, attributes: ['id', 'nom', 'prenom', 'telephone'] },
        { model: Paiement, include: { model: User, as: 'encaisseur', attributes: ['nom'] } },
      ],
      order: [[Paiement, 'date', 'ASC'], [Paiement, 'id', 'ASC']],
    });
    if (!vente) return redirectWithMessage(req, res, 'Vente introuvable.', 'danger', '/ventes/redevable');

    const montantTotal = vente.quantite * vente.prix_unitaire;
    const montantPayes = (vente.Paiements || []).reduce((s, p) => s + Number(p.montant), 0);
    const reste = vente.type_paiement === 'total' ? 0 : Math.max(montantTotal - montantPayes, 0);
    const vendeur = vente.user ? await User.findByPk(vente.user, { attributes: ['nom', 'profil'] }) : null;

    // Les autres dettes du client (rappel, sans les détailler) : ventes non « total » avec un reste
    const autres = await Vente.findAll({
      where: { id_client: vente.id_client, type_paiement: { [Op.ne]: 'total' } },
      include: [{ model: Paiement, attributes: ['montant'] }],
    });
    let detteClient = 0, nbDettes = 0;
    for (const v of autres) {
      const r = v.quantite * v.prix_unitaire - (v.Paiements || []).reduce((s, p) => s + Number(p.montant), 0);
      if (r > 0.01) { detteClient += r; nbDettes++; }
    }

    res.render('ventes/versements_vente', {
      vente, montantTotal, montantPayes, reste, soldee: reste <= 0.01, vendeur,
      detteClient, nbDettes,
      retour: RETOURS_DETAIL[req.query.retour] || RETOURS_DETAIL.redevable,
      // Versement seulement depuis les redevables (admin, gestionnaire : les profils qui ont ce menu)
      peutVerser: reste > 0.01 && (!req.query.retour || req.query.retour === 'redevable')
        && ['admin', 'gestionnaire'].includes(req.session.user?.profil),
      dateDuJour: aujourdhui(),
      message: req.flash('message')[0] || null,
      pageTitle: `Vente n° ${vente.id}`,
    });
  } catch (err) {
    console.error(err);
    return redirectWithMessage(req, res, 'Erreur lors du chargement de la vente.', 'danger', '/ventes/redevable');
  }
};

// Liste des versements d’un client
 exports.versementsClient = async (req, res) => { try { const { id_client } = req.params; 
 // On ne récupère que les ventes avec 






 // type_paiement = 'echelonne'
  const ventes = await Vente.findAll({ where: { id_client, type_paiement: 'echellonner' 
    // <-- le filtre important ici
     }, include: { model: Paiement, include: { model: User, as: 'encaisseur', attributes: ['nom'] } }, order: [['createdAt', 'DESC']] });
     let client=await Client.findByPk(id_client);
      res.render('ventes/versements_client', { ventes, cl: client, message: req.flash('message')[0] || null, pageTitle: 'Versements du client' });
     } catch (err) { console.error(err); 
      redirectWithMessage(req, res, 'Erreur lors du chargement des versements.', 'danger'); } };


      function convertToISO(dateFR) {
  const [jour, mois, annee] = dateFR.split('/');
  return `${annee}-${mois}-${jour}`; // Format MySQL
}

// 'AAAA-MM-JJ' (DATEONLY) -> 'JJ/MM/AAAA'
function convertToFR(dateISO) {
  const [annee, mois, jour] = String(dateISO).split('-');
  return `${jour}/${mois}/${annee}`;
}

// Seuls ces profils apparaissent dans le select "Caissier" du filtre des ventes
const PROFILS_CAISSIER_FILTRE = ['admin', 'caissier', 'gestionnaire'];

exports.ventesFiltrees = async (req, res) => {
  try {
    // Sans le droit « ventes.filtre_tous » (caissier) : seulement ses propres ventes, quoi que dise l'URL
    const restreint = !peut(req, 'ventes.filtre_tous');
    const moi = req.session.user;

    // Si aucun filtre soumis, afficher le formulaire vide
    if (!req.query.date_debut) {
      const clients = await Client.findAll();
      const users   = restreint
        ? await User.findAll({ where: { id: moi.id } })
        : await User.findAll({ where: { profil: PROFILS_CAISSIER_FILTRE } });
      return res.render('ventes/filtre', {
        clients, users, restreint,
        ventes: [],
        montantTotalVentes: 0, montantPaye: 0, resteTotal: 0,
        id_client: '', type_vente: '', id_user: restreint ? String(moi.id) : '',
        date_debut: '', date_fin: '',
        pageTitle: 'Filtrer les ventes',
        message: req.flash('message')[0] || null
      });
    }

    // Variables locales (avant : globales implicites, partagées entre les requêtes de plusieurs utilisateurs)
    const date_debut = req.query.date_debut || new Date().toLocaleDateString('fr-FR');
    const date_fin = req.query.date_fin || new Date().toLocaleDateString('fr-FR');
    const id_client = req.query.id_client || 'tous';
    const type_vente = req.query.type_vente || 'tous';
    const id_user = restreint ? String(moi.id) : (req.query.id_user || 'tous');


   
   

    const whereClause = {
      date_vente: { [Op.between]: [new Date(convertToISO(date_debut)), new Date(convertToISO(date_fin))] }
    };

    if (id_client && id_client !== 'tous') whereClause.id_client = id_client;
    if (type_vente && type_vente !== 'tous') whereClause.type_vente = type_vente;
    if (id_user && id_user !== 'tous') whereClause.user = id_user;

    // Récupérer les ventes
    const ventes = await Vente.findAll({
      where: whereClause,
      include: [
        { model: Paiement, as: 'Paiements' },
        { model: Client, as: 'Client', attributes: ['nom', 'prenom'] }
      ],
      order: [['date_vente', 'DESC'], ['createdAt', 'DESC']]
    });

    // Caissiers indexés par id pour afficher qui a fait chaque vente
    const tousUsers = await User.findAll({ attributes: ['id', 'login', 'nom'] });
    const usersParId = {};
    tousUsers.forEach(u => { usersParId[u.id] = u; });

    // Une ligne par vente (heure = heure de saisie, date_vente n'ayant pas d'heure)
    const lignesVentes = ventes.map(v => {
      const montantTotal = v.quantite * v.prix_unitaire || 0;
      const montantPayes = v.Paiements?.reduce((s, p) => s + p.montant, 0) || 0;
      const caissier = usersParId[v.user];

      return {
        client: v.Client,
        date_vente: v.date_vente ? convertToFR(v.date_vente) : '-',
        date_tri: v.createdAt ? new Date(v.createdAt).getTime() : 0,
        heure_vente: v.createdAt
          ? new Date(v.createdAt).toLocaleTimeString('fr-FR', { timeZone: 'Africa/Niamey', hour: '2-digit', minute: '2-digit' })
          : '-',
        caissier: caissier ? caissier.login : '-',
        type_vente: v.type_vente,
        quantite: v.quantite,
        montantTotal,
        montantPayes,
        reste: montantTotal - montantPayes
      };
    });

    // Calculer totaux globaux
    const montantTotalVentes = lignesVentes.reduce((sum, v) => sum + v.montantTotal, 0);
    const montantPaye = lignesVentes.reduce((sum, v) => sum + v.montantPayes, 0);
    const resteTotal = lignesVentes.reduce((sum, v) => sum + v.reste, 0);

    // Récupérer la liste des clients pour le filtre
    let clients = [];
    if (id_client && id_client !== 'tous') {
      const client = ventes[0]?.Client || (await Client.findByPk(id_client));
      if (client) clients.push(client);
    } else {
      clients = await Client.findAll();
    }


     let users = [];
    if (id_user && id_user !== 'tous') {
      const user = users[0]?.User || (await User.findByPk(id_user));
      if (user) users.push(user);
    } else {
      users = await User.findAll({ where: { profil: PROFILS_CAISSIER_FILTRE } });
    }

    res.render('ventes/filtre', {
      clients, users, restreint,
      ventes: lignesVentes,
      montantTotalVentes,
      montantPaye,
      resteTotal,
      id_client: id_client || '',
      id_user: id_user || '',
      type_vente: type_vente || '',
      date_debut: date_debut || '',
      date_fin: date_fin || '',
      pageTitle: id_client && id_client !== 'tous'
        ? `Ventes de ${clients[0]?.nom || ''} ${clients[0]?.prenom || ''} du ${date_debut} au ${date_fin}`
        : `Ventes filtrées du ${date_debut} au ${date_fin}`,
      message: req.flash('message')[0] || null
    });

  } catch (err) {
    console.error('Erreur filtrage ventes:', err);
    redirectWithMessage(req, res, 'Erreur lors du filtrage des ventes.', 'danger');
  }
};




