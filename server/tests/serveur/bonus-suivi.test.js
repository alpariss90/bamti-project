// Bonus clients, fonctionnalité 6 : suivi des bonus (admin seulement) — une ligne par bonus, comptée une seule fois
// à sa source (vente, carte, ticket, feuille de tournée de commandes), « donné par » = qui l'a décidé ; ventes
// annulées, tickets annulés, feuilles annulées et commandes revenues en entier non comptés ; filtres (période,
// utilisateur, origine) ; situation par utilisateur (nombre, payés, bonus, part offerte) ; version imprimable ; menu.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const cartes = require('../../services/cartes');
const bonusSuivi = require('../../services/bonusSuivi');
const STOCK = require('../../config/stock');

const { Vente, Ticket, Tournee, Commande, BonEnlevement, StockSachetEntree } = db;

let patron;
let gestionnaire;
let caissier;
let ali;
let halima;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  patron = await connecterWeb('admin', { nom: 'Patron' });
  gestionnaire = await connecterWeb('gestionnaire', { nom: 'Issa Gestion' });
  caissier = await connecterWeb('caissier', { nom: 'Awa Caisse' });
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  halima = await creerClient({ nom: 'Maison', prenom: 'Halima' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
const vendre = (champs = {}) => caissier.agent.post('/ventes/createOrUpdateCaissier').type('form').send({
  id_client: ali.id, type_vente: 'usine', quantite: 150, prix_unitaire: 25, type_paiement: 'total', ...champs,
});
async function ticket(agent, champs = {}) {
  await texte(agent, await agent.post('/tickets/createOrUpdate').type('form').send({
    id_client: halima.id, quantite: 150, nom_chauffeur: 'Moussa', marque_voiture: 'Hilux', ...champs,
  }));
  return Ticket.findOne({ order: [['id', 'DESC']] });
}
async function commande(client, quantite) {
  await texte(patron.agent, await patron.agent.post('/commandes/createOrUpdate').type('form')
    .send({ id_client: client.id, quantite, prix_unitaire: 350, date_commande: aujourdhui(), telephone: '90000000' }));
  return Commande.findOne({ order: [['id', 'DESC']] });
}
const feuille = (agent, c, bonus) => agent.post('/commandes/tournee').type('form')
  .send({ ids: [c.id], livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE', [`bonus_${c.id}`]: bonus });
const periode = { du: ajouterJours(aujourdhui(), -1), au: aujourdhui() };

describe('droits et menu', () => {
  test('admin seulement ; lien « Bonus clients » dans le menu de l’admin', async () => {
    for (const u of [gestionnaire, caissier]) {
      expect((await u.agent.get('/bonus/detail')).headers.location).toBe('/');
      expect((await u.agent.get('/bonus/situation')).headers.location).toBe('/');
    }
    const page = await patron.agent.get('/bonus/detail');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Aucun bonus offert sur cette période');
    expect(page.text).toContain('href="/bonus/detail"');
    expect(page.text).toContain('href="/bonus/situation"');
    expect((await gestionnaire.agent.get('/commandes/jour')).text).not.toContain('href="/bonus/detail"');
  });
});

describe('une ligne par bonus, à sa source', () => {
  test('vente, carte, ticket, commande : donné par qui l’a décidé ; vente du ticket et de la commande pas recomptées', async () => {
    // Vente de la caissière : 150 + 6 ; vente sans bonus : pas de ligne
    await vendre({ bonus: '6' });
    await vendre({ bonus: '0', id_client: halima.id });
    // Carte chargée par la caissière : 100 + 4
    const [carte] = (await cartes.cartesAImprimer({ type: 'client', ids: [ali.id], idUser: patron.user.id })).map(x => x.carte);
    await caissier.agent.post('/caisse-cartes/charger').type('form').send({ numero: carte.numero, quantite: 100, prix_unitaire: 50, bonus: '4' });
    // Ticket créé par le patron (150 + 7), retiré puis vendu par la caissière
    const t = await ticket(patron.agent, { bonus: '7' });
    const bonTicket = await BonEnlevement.findOne({ where: { origine_type: 'ticket', origine_id: t.id } });
    await stockEau.enlever({ id_bon: bonTicket.id, quantite: 157, id_user: caissier.user.id });
    await texte(caissier.agent, await caissier.agent.post(`/tickets/vente/${t.id}`).type('form').send({ date_paiement: aujourdhui(), montant_recu: 0 }));
    expect((await t.reload()).statut).toBe('VENTE EFFECTUEE');
    expect((await t.reload()).id_user).toBe(patron.user.id);
    // Commande : feuille créée par le gestionnaire avec 5 de bonus, livrée, validée par le patron
    const c = await commande(ali, 100);
    await feuille(gestionnaire.agent, c, 5);
    const tr = await tournees.trouverTournee((await Tournee.findOne()).code);
    await tournees.depart({ id_tournee: tr.id, id_user: patron.user.id });
    await tournees.retour({ id_tournee: tr.id, ramenes: { [tr.lignes[0].id]: 0 }, id_user: patron.user.id });
    await texte(patron.agent, await patron.agent.post(`/commandes/valider/${c.id}`).type('form').send({ date_paiement: aujourdhui(), montant_recu: 0 }));
    expect(await Vente.findOne({ where: { bonus_origine: 'commande' } })).toMatchObject({ quantite: 100, bonus: 5 });
    expect(await Vente.findOne({ where: { bonus_origine: 'ticket' } })).toMatchObject({ bonus: 7 });

    const { lignes, total } = await bonusSuivi.detail(periode);
    const resume = lignes.map(l => [l.origine, l.client, l.quantite, l.bonus, l.donne_par, l.etat]);
    expect(resume).toEqual(expect.arrayContaining([
      ['vente', 'Boutique Ali', 150, 6, 'Awa Caisse', 'Pas encore retiré'],
      ['carte', 'Boutique Ali', 100, 4, 'Awa Caisse', 'Chargé sur la carte'],
      ['ticket', 'Maison Halima', 150, 7, 'Patron', 'Remis'],
      ['commande', 'Boutique Ali', 100, 5, 'Issa Gestion', 'Livré'],
    ]));
    expect(total).toEqual({ nb: 4, quantite: 500, bonus: 22 });

    // Page : lignes et totaux ; filtres utilisateur et origine
    const page = (await patron.agent.get(`/bonus/detail?du=${periode.du}&au=${periode.au}`)).text;
    expect(page).toContain('data-total-bonus="22"');
    expect(page).toContain('Issa Gestion');
    const parCaisse = (await patron.agent.get(`/bonus/detail?du=${periode.du}&au=${periode.au}&utilisateur=${caissier.user.id}`)).text;
    expect(parCaisse).toContain('data-total-bonus="10"');
    const tickets = (await patron.agent.get(`/bonus/detail?du=${periode.du}&au=${periode.au}&origine=ticket`)).text;
    expect(tickets).toContain('data-total-bonus="7"');
    expect(tickets).not.toContain('data-origine="vente"');
  });

  test('pas comptés : vente annulée, ticket annulé, feuille annulée, commande revenue en entier ou laissée à l’usine', async () => {
    const res = await vendre({ bonus: '6' });
    expect(res.status).toBe(302);
    const vente = await Vente.findOne();
    await texte(patron.agent, await patron.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'erreur de saisie' }));
    expect(await Vente.count({ where: { id: vente.id } })).toBe(0);

    const t = await ticket(patron.agent, { bonus: '5' });
    await texte(patron.agent, await patron.agent.post(`/tickets/delete/${t.id}`).type('form').send({}));
    expect((await t.reload()).statut).toBe('ANNULE');

    const c = await commande(ali, 100);
    await feuille(patron.agent, c, 5);
    let tr = await Tournee.findOne();
    expect((await bonusSuivi.detail(periode)).lignes.map(l => [l.origine, l.etat])).toContainEqual(['commande', 'Feuille imprimée, pas encore partie']);
    await tournees.annulerTournee({ id_tournee: tr.id, motif: 'erreur', id_user: patron.user.id });

    await feuille(patron.agent, c, 4);
    tr = await tournees.trouverTournee((await Tournee.findOne({ where: { statut: 'preparee' } })).code);
    await tournees.depart({ id_tournee: tr.id, id_user: patron.user.id });
    expect((await bonusSuivi.detail(periode)).lignes.map(l => [l.origine, l.bonus, l.etat])).toContainEqual(['commande', 4, 'En route']);
    await tournees.retour({ id_tournee: tr.id, ramenes: { [tr.lignes[0].id]: 104 }, id_user: patron.user.id });

    const h = await commande(halima, 60);
    const autre = await commande(ali, 80);
    await patron.agent.post('/commandes/tournee').type('form')
      .send({ ids: [h.id, autre.id], livreur: 'Issa', immatriculation: 'AB', [`bonus_${h.id}`]: 3, [`bonus_${autre.id}`]: 0 });
    const t3 = await tournees.trouverTournee((await Tournee.findOne({ where: { statut: 'preparee' } })).code);
    await tournees.depart({ id_tournee: t3.id, quantites: { [t3.lignes.find(l => l.bonus === 3).id]: 0 }, id_user: patron.user.id });

    const { lignes, total } = await bonusSuivi.detail(periode);
    expect(lignes).toEqual([]);
    expect(total).toEqual({ nb: 0, quantite: 0, bonus: 0 });
  });

  test('ticket vendu sans tout retirer : seul le bonus retiré compte', async () => {
    const t = await ticket(patron.agent, { bonus: '7' });
    const bon = await BonEnlevement.findOne({ where: { origine_type: 'ticket', origine_id: t.id } });
    await stockEau.enlever({ id_bon: bon.id, quantite: 153, id_user: caissier.user.id }); // 150 + 3 de bonus
    await texte(caissier.agent, await caissier.agent.post(`/tickets/vente/${t.id}`).type('form').send({ date_paiement: aujourdhui(), montant_recu: 0 }));
    const { lignes } = await bonusSuivi.detail(periode);
    expect(lignes.map(l => [l.origine, l.bonus, l.etat])).toEqual([['ticket', 3, 'Remis en partie (3 sur 7)']]);
  });

  test('hors période : rien', async () => {
    await vendre({ bonus: '6' });
    const hier = ajouterJours(aujourdhui(), -1);
    expect((await bonusSuivi.detail({ du: ajouterJours(hier, -5), au: hier })).total.nb).toBe(0);
    expect((await bonusSuivi.detail({ du: aujourdhui(), au: aujourdhui() })).total.nb).toBe(1);
  });
});

describe('situation par utilisateur et impression', () => {
  test('une ligne par utilisateur, la plus généreuse d’abord, part offerte ; version imprimable', async () => {
    await vendre({ bonus: '6' }); // Awa : 150 + 6
    await vendre({ bonus: '9', quantite: 100 }); // Awa : 100 + 9
    await ticket(patron.agent, { bonus: '7' }); // Patron : 150 + 7

    const { utilisateurs, total } = await bonusSuivi.situation(periode);
    expect(utilisateurs.map(u => [u.nom, u.nb, u.quantite, u.bonus, u.part])).toEqual([
      ['Awa Caisse', 2, 250, 15, 6],
      ['Patron', 1, 150, 7, 4.7],
    ]);
    expect(utilisateurs[0].parOrigine).toMatchObject({ vente: 15, ticket: 0 });
    expect(total).toMatchObject({ nb: 3, quantite: 400, bonus: 22, part: 5.5 });

    const page = (await patron.agent.get(`/bonus/situation?du=${periode.du}&au=${periode.au}`)).text;
    expect(page).toContain(`data-utilisateur="${caissier.user.id}"`);
    expect(page).toContain('data-total-bonus="22"');
    expect(page).toContain(`/bonus/detail?du=${periode.du}&au=${periode.au}&utilisateur=${caissier.user.id}`);

    const impression = (await patron.agent.get(`/bonus/situation?du=${periode.du}&au=${periode.au}&imprimer=1`)).text;
    expect(impression).toContain('Bonus offerts par utilisateur');
    expect(impression).toContain('Awa Caisse');
    expect(impression).toContain('Vu par le directeur');
    expect(impression).toContain('window.print()');
    expect(impression).not.toContain('href="/bonus/detail"'); // pas de menu

    const detail = (await patron.agent.get(`/bonus/detail?du=${periode.du}&au=${periode.au}&utilisateur=${patron.user.id}&imprimer=1`)).text;
    expect(detail).toContain('Détail des bonus offerts aux clients');
    expect(detail).toContain('Donné par : <strong>Patron</strong>');
    expect(detail).toContain('Total (1 bonus)');
  });
});
