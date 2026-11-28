// Étape 3, fonctionnalité 9 : commande unique de la bascule (scripts/bascule.js) — refus si les bons ne sont pas
// activés ; bons des commandes en attente, réservations non livrées et tickets non livrés ; compte rendu ; relancer
// ne crée rien de plus.
const { viderBase, creerUtilisateur, creerClient, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const STOCK = require('../../config/stock');
const { basculer, compteRendu } = require('../../scripts/bascule');

const { Commande, Reservation, Ticket, BonEnlevement } = db;

afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

beforeEach(async () => {
  await viderBase();
  const user = await creerUtilisateur('admin');
  await creerClient({ nom: 'Anonyme', prenom: '' });
  const client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  // Créés avant la bascule : sans bon
  await Commande.create({ id_client: client.id, quantite: 100, prix_unitaire: 350, statut: 'en attente' });
  await Commande.create({ id_client: client.id, quantite: 50, prix_unitaire: 350, statut: 'livrée' });
  await Reservation.create({ nom_prenom: 'Awa Issa', telephone: '90000000', adresse: 'Koubia', prix_unitaire: 350, qte: 200, date_livraison: aujourdhui(), is_livre: false, user: user.id });
  await Ticket.create({ id_client: client.id, quantite: 70, nom_chauffeur: 'Moussa', marque_voiture: 'Hilux', statut: 'NON LIVRE' });
  await Ticket.create({ id_client: client.id, quantite: 30, nom_chauffeur: 'Issa', marque_voiture: 'Toyota', statut: 'LIVRE' });
});

test('refus tant que les bons ne sont pas activés : rien n’est créé', async () => {
  await expect(basculer()).rejects.toThrow('bonsActifs: true');
  expect(await BonEnlevement.count()).toBe(0);
});

test('un bon pour chaque commande en attente, réservation non livrée, ticket non livré ; relancer ne crée rien', async () => {
  STOCK.bonsActifs = true;
  const r = await basculer();
  expect(r).toEqual({ commandes: 1, reservations: 1, tickets: 1 });
  expect(compteRendu(r)).toBe('Bons créés : 1 commande(s) en attente, 1 réservation(s) non livrée(s), 1 ticket(s) non livré(s).');
  expect((await BonEnlevement.findAll({ order: [['origine_type', 'ASC']] })).map(b => [b.origine_type, b.quantite_due]))
    .toEqual([['commande', 100], ['reservation', 200], ['ticket', 70]]);

  const encore = await basculer();
  expect(encore).toEqual({ commandes: 0, reservations: 0, tickets: 0 });
  expect(compteRendu(encore)).toContain('Rien à faire');
  expect(await BonEnlevement.count()).toBe(3);
});
