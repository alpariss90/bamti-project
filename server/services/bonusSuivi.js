// Suivi des bonus clients (fonctionnalité 6, décisions du 2026-12-17) : qui a offert quoi, à qui, quand.
// Réservé à l'admin (droit « bonus.suivi »). Une ligne par bonus, comptée UNE seule fois, à sa source :
//   - Vente (caisse) et Carte : la vente (ventes.bonus_origine = 'vente' / 'carte') ; donné par = qui a enregistré
//     la vente ; une vente annulée est supprimée de « ventes » : elle n'apparaît plus ;
//   - Sortie chauffeur : la vente de la répartition (bonus_origine = 'sortie') ; donné par = qui a réparti ;
//     remis en ville par le chauffeur (ses sachets sont sortis avec le bon de la sortie) ;
//   - Ticket : le ticket (bonus décidé à sa création ; donné par = tickets.id_user) ; ticket annulé : pas compté ;
//     ticket vendu alors que le client n'a pas tout retiré : seul le bonus réellement retiré compte ;
//   - Commande : la ligne de la feuille de tournée (bonus décidé à la création de la feuille ; donné par = son
//     créateur) ; feuille annulée, commande laissée à l'usine (chargée 0) ou revenue en entier : pas comptée.
// Les ventes faites depuis un ticket ou une commande gardent leur bonus (reçu, liste) mais ne sont pas recomptées.
// Date : date de la vente, jour de création du ticket, date de la feuille de tournée.
const { Op, fn, col, where: sqlWhere } = require('sequelize');
const db = require('../models');
const { STATUT: STATUT_TICKET } = require('./ticketsBons');
const { ajouterJours } = require('./rapport/periode');

const { Vente, Ticket, Tournee, TourneeLigne, BonEnlevement, Commande, Client, User } = db;

const ORIGINES = { vente: 'Vente', carte: 'Carte', ticket: 'Ticket', commande: 'Commande', sortie: 'Sortie chauffeur' };

const nomClient = c => (c ? `${c.nom || ''} ${c.prenom || ''}`.trim() || '-' : '-');

// État d'un bonus porté par un bon d'enlèvement (vente, ticket)
function etatDuBon(bon) {
  if (!bon) return 'Remis';
  const retire = bon.quantite_enlevee || 0;
  if (retire >= bon.quantite_due) return 'Remis';
  if (retire > 0) return 'Retiré en partie';
  return 'Pas encore retiré';
}

async function bonsPar(origine_type, ids) {
  if (!ids.length) return new Map();
  const bons = await BonEnlevement.findAll({ where: { origine_type, origine_id: { [Op.in]: ids } } });
  return new Map(bons.map(b => [b.origine_id, b]));
}

async function lignesVentes({ du, au }) {
  const ventes = await Vente.findAll({
    where: { bonus: { [Op.gt]: 0 }, bonus_origine: { [Op.in]: ['vente', 'carte', 'sortie'] }, date_vente: { [Op.between]: [du, au] } },
    order: [['date_vente', 'ASC'], ['id', 'ASC']],
  });
  const bons = await bonsPar('vente', ventes.map(v => v.id));
  return ventes.map(v => ({
    date: String(v.date_vente).slice(0, 10),
    origine: v.bonus_origine,
    reference: v.bonus_origine === 'sortie' ? `Vente n° ${v.id} (sortie n° ${v.id_sortie})` : `Vente n° ${v.id}`,
    id_client: v.id_client,
    quantite: v.quantite,
    bonus: v.bonus,
    id_user: v.user,
    etat: { carte: 'Chargé sur la carte', sortie: 'Remis par le chauffeur' }[v.bonus_origine] || etatDuBon(bons.get(v.id)),
  }));
}

// Jour (AAAA-MM-JJ) d'une date, à l'heure du serveur (celle affichée partout)
const jourLocal = d => new Date(d).toLocaleDateString('sv-SE');

async function lignesTickets({ du, au }) {
  // Un jour de marge de chaque côté (base en UTC ou à l'heure locale), puis tri exact sur le jour local
  const tickets = (await Ticket.findAll({
    where: {
      bonus: { [Op.gt]: 0 },
      statut: { [Op.ne]: STATUT_TICKET.ANNULE },
      [Op.and]: [sqlWhere(fn('DATE', col('createdAt')), { [Op.between]: [ajouterJours(du, -1), ajouterJours(au, 1)] })],
    },
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
  })).filter(t => jourLocal(t.createdAt) >= du && jourLocal(t.createdAt) <= au);
  const bons = await bonsPar('ticket', tickets.map(t => t.id));
  const lignes = [];
  for (const t of tickets) {
    const bon = bons.get(t.id);
    let bonus = t.bonus;
    let etat = bon ? etatDuBon(bon) : ([STATUT_TICKET.LIVRE, STATUT_TICKET.VENDU].includes(t.statut) ? 'Remis' : 'Pas encore retiré');
    // Ticket vendu sans que tout soit retiré : seul le bonus réellement retiré compte
    if (bon && t.statut === STATUT_TICKET.VENDU && (bon.quantite_enlevee || 0) < bon.quantite_due) {
      bonus = Math.min(t.bonus, Math.max((bon.quantite_enlevee || 0) - t.quantite, 0));
      etat = `Remis en partie (${bonus} sur ${t.bonus})`;
    }
    if (bonus <= 0) continue;
    lignes.push({
      date: jourLocal(t.createdAt),
      origine: 'ticket',
      reference: `Ticket n° ${t.id}`,
      id_client: t.id_client,
      quantite: t.quantite,
      bonus,
      id_user: t.id_user,
      etat,
    });
  }
  return lignes;
}

async function lignesCommandes({ du, au }) {
  const lignes = await TourneeLigne.findAll({
    where: { bonus: { [Op.gt]: 0 } },
    include: [
      { model: Tournee, as: 'tournee', required: true,
        where: { type: 'commande', statut: { [Op.ne]: 'annulee' }, date_tournee: { [Op.between]: [du, au] } } },
      { model: BonEnlevement, as: 'bon' },
    ],
    order: [['id', 'ASC']],
  });
  const idsCommandes = lignes.map(l => l.bon && l.bon.origine_id).filter(Boolean);
  const commandes = idsCommandes.length
    ? await Commande.findAll({ where: { id: { [Op.in]: idsCommandes } }, attributes: ['id', 'id_client'] })
    : [];
  const clientDe = new Map(commandes.map(c => [c.id, c.id_client]));
  const resultat = [];
  for (const l of lignes) {
    const t = l.tournee;
    const charge = l.quantite_chargee || 0;
    // Pas donné : laissée à l'usine au départ, ou revenue en entier
    if (t.statut !== 'preparee' && charge === 0) continue;
    if (t.statut === 'rentree' && (l.quantite_ramenee || 0) >= charge) continue;
    const idCommande = l.bon ? l.bon.origine_id : null;
    resultat.push({
      date: String(t.date_tournee).slice(0, 10),
      origine: 'commande',
      reference: idCommande ? `Commande n° ${idCommande}` : 'Commande',
      id_client: clientDe.get(idCommande) || null,
      quantite: l.quantite_prevue,
      bonus: l.bonus,
      id_user: t.id_user_creation,
      etat: { preparee: 'Feuille imprimée, pas encore partie', partie: 'En route', rentree: 'Livré' }[t.statut] || t.statut,
    });
  }
  return resultat;
}

// Détail : { lignes, total: { nb, quantite, bonus } } — filtres du, au (AAAA-MM-JJ), id_user (facultatif),
// origine (facultative : vente, carte, ticket, commande, sortie)
async function detail({ du, au, id_user = null, origine = null }) {
  let lignes = [
    ...await lignesVentes({ du, au }),
    ...await lignesTickets({ du, au }),
    ...await lignesCommandes({ du, au }),
  ];
  if (id_user) lignes = lignes.filter(l => Number(l.id_user) === Number(id_user));
  if (origine) lignes = lignes.filter(l => l.origine === origine);
  lignes.sort((a, b) => a.date.localeCompare(b.date) || a.origine.localeCompare(b.origine));

  const idsClients = [...new Set(lignes.map(l => l.id_client).filter(Boolean))];
  const idsUsers = [...new Set(lignes.map(l => l.id_user).filter(Boolean))];
  const clients = idsClients.length ? await Client.findAll({ where: { id: { [Op.in]: idsClients } }, attributes: ['id', 'nom', 'prenom'] }) : [];
  const users = idsUsers.length ? await User.findAll({ where: { id: { [Op.in]: idsUsers } }, attributes: ['id', 'nom', 'login'] }) : [];
  const nomsClients = new Map(clients.map(c => [c.id, nomClient(c)]));
  const nomsUsers = new Map(users.map(u => [u.id, u.nom || u.login]));
  for (const l of lignes) {
    l.client = nomsClients.get(l.id_client) || '-';
    l.donne_par = l.id_user ? nomsUsers.get(l.id_user) || `Utilisateur n° ${l.id_user}` : 'Inconnu';
    l.origine_libelle = ORIGINES[l.origine];
  }
  return {
    lignes,
    total: {
      nb: lignes.length,
      quantite: lignes.reduce((s, l) => s + l.quantite, 0),
      bonus: lignes.reduce((s, l) => s + l.bonus, 0),
    },
  };
}

// Part offerte en % (1 décimale) : bonus / sachets payés
const part = (bonus, quantite) => (quantite > 0 ? Math.round((bonus / quantite) * 1000) / 10 : 0);

// Situation par utilisateur : une ligne par personne qui a offert un bonus sur la période, la plus généreuse d'abord
async function situation({ du, au }) {
  const { lignes, total } = await detail({ du, au });
  const parUser = new Map();
  for (const l of lignes) {
    const cle = l.id_user || 0;
    if (!parUser.has(cle)) {
      parUser.set(cle, { id_user: l.id_user || null, nom: l.donne_par, nb: 0, quantite: 0, bonus: 0,
        parOrigine: { vente: 0, carte: 0, ticket: 0, commande: 0, sortie: 0 } });
    }
    const u = parUser.get(cle);
    u.nb += 1;
    u.quantite += l.quantite;
    u.bonus += l.bonus;
    u.parOrigine[l.origine] += l.bonus;
  }
  const utilisateurs = [...parUser.values()]
    .map(u => ({ ...u, part: part(u.bonus, u.quantite) }))
    .sort((a, b) => b.bonus - a.bonus || a.nom.localeCompare(b.nom));
  return { utilisateurs, total: { ...total, part: part(total.bonus, total.quantite) } };
}

module.exports = { ORIGINES, detail, situation, _interne: { etatDuBon, part } };
