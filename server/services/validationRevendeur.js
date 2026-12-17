// Validation des ventes d'un revendeur pour une date : tables d'attente (clients_tmp, ventes_tmp, paiements_tmp,
// reçues du téléphone) → tables officielles (clients, ventes, paiements).
// Utilisée par la clôture de la journée du revendeur (services/journeeRevendeur.js, validation automatique)
// et par la page web Revendeurs → Synchroniser (controllers/syncRevendeurController.js).
//
// Ventes    : celles du revendeur datées du jour choisi, pas encore validées.
// Paiements : ceux du revendeur datés du jour choisi OU AVANT, pas encore validés,
//             y compris sur une vente validée un jour précédent (versement tardif).
//             La vente officielle est retrouvée par ventes_tmp.id_vente_officielle.
// Le revendeur encaisse lui-même ses ventes : les paiements officiels sont à son nom (id_user = revendeur).
const { Op } = require('sequelize');
const db = require('../models');

const { ClientTmp, VenteTmp, PaiementTmp, Client, Vente, Paiement, ClientClientTmp } = db;

// Écart toléré sur les montants (arrondis des FLOAT)
const TOLERANCE = 0.01;

async function validerVentesRevendeur({ id_user, date, transaction: t }) {
  const ventesTmp = await VenteTmp.findAll({
    where: { user: id_user, date_vente: date, is_sync: false },
    transaction: t
  });

  const paiementsTmp = await PaiementTmp.findAll({
    where: { is_sync: false, date: { [Op.lte]: date } },
    include: [{ model: VenteTmp, as: 'vente', where: { user: id_user }, attributes: ['id', 'id_vente_officielle'] }],
    order: [['date', 'ASC'], ['id', 'ASC']],
    transaction: t
  });

  const resultat = { clients: 0, ventes: 0, paiements: 0, paiementsEnAttente: 0, rien: false };
  if (!ventesTmp.length && !paiementsTmp.length) {
    resultat.rien = true;
    return resultat;
  }

  // ── 1. Clients : id_client_tmp → id_client officiel ──
  const clientIdMap = {};
  for (const tmpId of [...new Set(ventesTmp.map(v => v.id_client))]) {
    if (tmpId <= 10000) {
      // Client officiel : même id dans clients_tmp et clients
      clientIdMap[tmpId] = tmpId;
      continue;
    }
    const lien = await ClientClientTmp.findOne({ where: { id_client_tmp: tmpId }, transaction: t });
    if (lien) {
      clientIdMap[tmpId] = lien.id_client;
      continue;
    }
    const clientTmp = await ClientTmp.findByPk(tmpId, { transaction: t });
    if (!clientTmp) continue;
    const nouveau = await Client.create({
      nom: clientTmp.nom,
      prenom: clientTmp.prenom,
      telephone: clientTmp.telephone || null,
      adresse: clientTmp.adresse || null
    }, { transaction: t });
    await ClientClientTmp.create({ id_client_tmp: tmpId, id_client: nouveau.id }, { transaction: t });
    await ClientTmp.update({ is_sync: true }, { where: { id: tmpId }, transaction: t });
    clientIdMap[tmpId] = nouveau.id;
    resultat.clients++;
  }

  // ── 2. Ventes ──
  const venteOfficielleParTmp = {};
  for (const vt of ventesTmp) {
    const idClient = clientIdMap[vt.id_client];
    if (!idClient) continue;
    const vente = await Vente.create({
      uuid: vt.uuid || null,
      type_vente: vt.type_vente,
      quantite: vt.quantite,
      observation: vt.observation || null,
      type_paiement: vt.type_paiement,
      montant: vt.montant,
      prix_unitaire: vt.prix_unitaire,
      date_vente: vt.date_vente,
      id_client: idClient,
      user: vt.user
    }, { transaction: t });
    venteOfficielleParTmp[vt.id] = vente.id;
    resultat.ventes++;
    await VenteTmp.update({ is_sync: true, id_vente_officielle: vente.id }, { where: { id: vt.id }, transaction: t });
  }

  // ── 3. Paiements (à son nom) ──
  const ventesTouchees = new Set();
  for (const pt of paiementsTmp) {
    const idVente = venteOfficielleParTmp[pt.id_vente] || pt.vente.id_vente_officielle;
    if (!idVente) {
      // Vente pas encore validée (autre date) : le versement attend
      resultat.paiementsEnAttente++;
      continue;
    }
    await Paiement.create({
      uuid: pt.uuid || null,
      montant: pt.montant,
      date: pt.date,
      id_vente: idVente,
      id_user,
      observation: pt.observation || null
    }, { transaction: t });
    resultat.paiements++;
    ventesTouchees.add(idVente);
    await PaiementTmp.update({ is_sync: true }, { where: { id: pt.id }, transaction: t });
  }

  // Vente soldée → type_paiement 'total' (comme à la caisse)
  for (const idVente of ventesTouchees) {
    const vente = await Vente.findByPk(idVente, { transaction: t });
    if (!vente || vente.type_paiement === 'total') continue;
    const totalPaye = (await Paiement.sum('montant', { where: { id_vente: idVente }, transaction: t })) || 0;
    if (totalPaye >= Number(vente.montant) - TOLERANCE) {
      await vente.update({ type_paiement: 'total' }, { transaction: t });
    }
  }

  return resultat;
}

module.exports = { validerVentesRevendeur, TOLERANCE };
