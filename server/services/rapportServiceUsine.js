// Rapport d'un service de l'usine (Services de l'usine, fonctionnalité 3, 2026-12-12) : toutes les opérations faites
// par la personne entre l'ouverture de son service et sa fermeture (ou maintenant si le service est en cours),
// avec les totaux et le stock de l'usine au début et à la fin.
//
// Opérations : production, sorties sur un bon (client, chargement de revendeur), retours (dont retour du soir d'un
// revendeur), départs et retours de tournée (une ligne par tournée), pertes, inventaires et leurs écarts.
// Même présentation que « Mes opérations » de la tablette (controllers/scanController.js).
const { Op } = require('sequelize');
const db = require('../models');
const stockEau = require('./stockEau');

const { ServiceUsine, User, MouvementStock, BonEnlevement, StockSachetEntree, Inventaire, Tournee } = db;

// Une opération hors ligne peut porter une heure de tablette jusqu'à 5 minutes avant l'ouverture (même tolérance
// que services/serviceUsine.js)
const TOLERANCE_MS = 5 * 60 * 1000;

const ORIGINE = {
  vente: 'vente', commande: 'commande', reservation: 'réservation', ticket: 'ticket',
  carte_famille: 'carte famille', carte_prepaye: 'carte prépayée', revendeur: 'revendeur', sortie: 'sortie chauffeur',
};

// Libellé d'un mouvement (hors tournée)
function libelle(m) {
  const revendeur = m.bon && m.bon.origine_type === 'revendeur';
  switch (m.type) {
    case 'enlevement': return revendeur ? 'Chargement d’un revendeur' : 'Sortie de sachets';
    case 'retour': return revendeur ? 'Retour du soir d’un revendeur' : 'Retour de sachets';
    case 'perte': return m.quantite > 0 ? 'Perte annulée' : 'Perte ou casse';
    case 'ajustement': return 'Écart d’inventaire';
    default: return m.type;
  }
}

async function rapport(idService) {
  const service = await ServiceUsine.findByPk(idService, {
    include: [
      { model: User, as: 'personne', attributes: ['id', 'nom'] },
      { model: User, as: 'ouvreur', attributes: ['id', 'nom', 'profil'] },
      { model: User, as: 'fermeur', attributes: ['id', 'nom', 'profil'] },
    ],
  });
  if (!service) return null;

  const debut = new Date(new Date(service.ouvert_le).getTime() - TOLERANCE_MS);
  const fin = service.ferme_le ? new Date(service.ferme_le) : new Date();
  const periode = { [Op.gte]: debut, [Op.lte]: fin };
  const idUser = service.id_user;

  const [mouvements, productions, inventaires] = await Promise.all([
    MouvementStock.findAll({
      where: { id_user: idUser, date_operation: periode },
      include: [{ model: BonEnlevement, as: 'bon', attributes: ['code', 'beneficiaire', 'origine_type'] }],
      order: [['date_operation', 'ASC'], ['id', 'ASC']],
    }),
    StockSachetEntree.findAll({ where: { id_user: idUser, createdAt: periode }, order: [['createdAt', 'ASC']] }),
    Inventaire.findAll({ where: { id_user: idUser, createdAt: periode }, order: [['createdAt', 'ASC']] }),
  ]);

  // Tournées : une ligne par départ et par retour (au lieu d'une ligne par client)
  const deTournee = mouvements.filter(m => m.id_tournee);
  const codes = deTournee.length
    ? Object.fromEntries((await Tournee.findAll({
      where: { id: [...new Set(deTournee.map(m => m.id_tournee))] }, attributes: ['id', 'code'],
    })).map(t => [t.id, t.code]))
    : {};
  const groupes = new Map();
  for (const m of deTournee) {
    const cle = `${m.id_tournee}-${m.type}`;
    const g = groupes.get(cle) || { m, effet: 0, clients: 0, anomalie: false };
    g.effet += m.quantite;
    g.clients++;
    g.anomalie = g.anomalie || m.anomalie;
    groupes.set(cle, g);
  }

  const operations = [
    ...[...groupes.values()].map(({ m, effet, clients, anomalie }) => ({
      date: m.date_operation,
      categorie: m.type === 'enlevement' ? 'sortie' : 'retour',
      libelle: m.type === 'enlevement' ? 'Départ de tournée' : 'Retour de tournée',
      detail: `Tournée ${codes[m.id_tournee] ? stockEau.formaterCode(codes[m.id_tournee]) : ''} · ${clients} client(s)`,
      effet, anomalie, source: m.source,
    })),
    ...mouvements.filter(m => !m.id_tournee).map(m => ({
      date: m.date_operation,
      categorie: { enlevement: 'sortie', retour: 'retour', perte: 'perte', ajustement: 'ajustement' }[m.type] || m.type,
      libelle: libelle(m),
      detail: [
        m.bon ? `Bon ${stockEau.formaterCode(m.bon.code)}` : null,
        m.bon && m.bon.beneficiaire ? m.bon.beneficiaire : null,
        m.bon && m.bon.origine_type !== 'revendeur' ? `(${ORIGINE[m.bon.origine_type] || m.bon.origine_type})` : null,
        m.motif || null,
      ].filter(Boolean).join(' · '),
      effet: m.quantite, anomalie: m.anomalie, source: m.source,
    })),
    ...productions.map(p => ({
      date: p.createdAt, categorie: 'production', libelle: 'Production',
      detail: p.observation || '', effet: p.quantite, anomalie: false, source: p.uuid ? 'mobile' : 'web',
    })),
    ...inventaires.map(i => ({
      date: i.createdAt, categorie: 'inventaire', libelle: 'Inventaire (comptage)',
      detail: `Compté ${i.stock_compte} · logiciel ${i.stock_calcule} · écart ${i.ecart > 0 ? '+' : ''}${i.ecart}`
        + (i.observation ? ` · ${i.observation}` : ''),
      effet: 0, anomalie: false, source: null,
    })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date));

  const somme = cat => operations.filter(o => o.categorie === cat).reduce((s, o) => s + o.effet, 0);
  const totaux = {
    production: somme('production'),
    sorties: -somme('sortie'),
    retours: somme('retour'),
    pertes: -somme('perte'),
    ajustements: somme('ajustement'),
    net: operations.reduce((s, o) => s + o.effet, 0),
    nombre: operations.length,
    anomalies: operations.filter(o => o.anomalie).length,
  };

  return { service, enCours: service.statut !== 'ferme', debut: service.ouvert_le, fin, operations, totaux };
}

module.exports = { rapport };
