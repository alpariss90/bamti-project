// Bonus clients, fonctionnalité 3 : le bonus sur les tickets (décisions du 2026-12-17).
// Saisi à la création (admin, gestionnaire) ; le bon porte quantité + bonus ; « Effectuer vente » : le client paie le
// retiré sans dépasser la quantité achetée, ce qui est retiré au-delà est le bonus remis (gardé sur la vente).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Ticket, BonEnlevement, Vente, StockSachetSortie, StockSachetEntree } = db;

let admin;
let caissier;
let anonyme;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  anonyme = await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  STOCK.bonsActifs = true;
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
const poster = async (agent, url, donnees = {}) => texte(agent, await agent.post(url).type('form').send(donnees));
const ouvrir = champs => poster(admin.agent, '/tickets/createOrUpdate', {
  id_client: client.id, quantite: 150, nom_chauffeur: 'Moussa', marque_voiture: 'Hilux', ...champs,
});
const dernierTicket = () => Ticket.findOne({ order: [['id', 'DESC']] });
const bonDe = t => BonEnlevement.findOne({ where: { origine_type: 'ticket', origine_id: t.id } });
const vendre = t => poster(admin.agent, `/tickets/vente/${t.id}`, { date_paiement: aujourdhui(), montant_recu: 0 });

describe('création', () => {
  test('ticket de 150 + 6 : bon de 156 avec son bonus', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    expect(t).toMatchObject({ quantite: 150, bonus: 6 });
    expect(await bonDe(t)).toMatchObject({ quantite_due: 156, bonus: 6, statut: 'ouvert' });
    expect((await stockEau.calculerStocks()).engage).toBe(156);
  });

  test.each([
    ['bonus vide à partir de 50 sachets', { bonus: '' }, 'obligatoire'],
    ['bonus au dixième', { bonus: '15' }, 'au plus 14'],
    ['bonus sous 50 sachets', { quantite: 30, bonus: '2' }, 'en dessous de 50'],
  ])('refusé : %s', async (_libelle, champs, message) => {
    expect(await ouvrir(champs)).toContain(message);
    expect(await Ticket.count()).toBe(0);
    expect(await BonEnlevement.count()).toBe(0);
  });

  test('client « Anonyme » : bonus refusé, ticket sans bonus accepté', async () => {
    expect(await ouvrir({ id_client: anonyme.id, bonus: '5' })).toContain('Anonyme');
    expect(await Ticket.count()).toBe(0);
    await ouvrir({ id_client: anonyme.id });
    expect((await dernierTicket()).bonus).toBe(0);
  });
});

describe('modification (tant que rien n’est retiré)', () => {
  test('nouvelle quantité et nouveau bonus : le bon suit', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    await poster(admin.agent, '/tickets/createOrUpdate', {
      id: t.id, id_client: client.id, quantite: 200, bonus: '8', nom_chauffeur: 'Issa', marque_voiture: 'Hilux',
    });
    expect(await t.reload()).toMatchObject({ quantite: 200, bonus: 8 });
    expect(await bonDe(t)).toMatchObject({ quantite_due: 208, bonus: 8 });
  });
});

describe('« Effectuer vente »', () => {
  test('tout retiré (156) : 150 payés, 6 de bonus sur la vente', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    const bon = await bonDe(t);
    await stockEau.enlever({ id_bon: bon.id, quantite: 156, id_user: admin.user.id });
    await vendre(t);
    const vente = await Vente.findOne();
    expect(vente).toMatchObject({ quantite: 150, bonus: 6, montant: 150 * 350 });
    expect((await t.reload()).statut).toBe('VENTE EFFECTUEE');
  });

  test('retrait incomplet (120) : 120 payés, pas de bonus', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    await stockEau.enlever({ id_bon: (await bonDe(t)).id, quantite: 120, id_user: admin.user.id });
    await vendre(t);
    expect(await Vente.findOne()).toMatchObject({ quantite: 120, bonus: 0 });
  });

  test('152 retirés : 150 payés, 2 de bonus', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    await stockEau.enlever({ id_bon: (await bonDe(t)).id, quantite: 152, id_user: admin.user.id });
    await vendre(t);
    expect(await Vente.findOne()).toMatchObject({ quantite: 150, bonus: 2 });
  });

  test('la fenêtre de vente annonce le montant sans le bonus', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    await stockEau.enlever({ id_bon: (await bonDe(t)).id, quantite: 156, id_user: admin.user.id });
    const html = (await admin.agent.get('/tickets/index')).text;
    expect(html).toContain('data-quantite="150"');
    expect(html).toContain(`data-total="${150 * 350}"`);
    expect(html).toContain('data-bonus="6"');
    expect(html).toContain('+ 6 bonus');
  });
});

describe('fiche du bon et ancien fonctionnement', () => {
  test('fiche imprimée par la caissière : 156 à retirer, dont 6 de bonus', async () => {
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    const res = await caissier.agent.post(`/tickets/livre/${t.id}`);
    const fiche = (await caissier.agent.get(res.headers.location)).text;
    expect(fiche).toContain('data-a-retirer="156"');
    expect(fiche).toContain('data-bonus="6"');
  });

  test('avant la bascule : vente de 150, sortie de 156', async () => {
    STOCK.bonsActifs = false;
    await ouvrir({ bonus: '6' });
    const t = await dernierTicket();
    await vendre(t);
    expect(await Vente.findOne()).toMatchObject({ quantite: 150, bonus: 6 });
    expect(await StockSachetSortie.sum('quantite')).toBe(156);
  });

  test('formulaire : champ Bonus et règle transmise', async () => {
    const html = (await admin.agent.get('/tickets/index')).text;
    expect(html).toContain('id="bonus" name="bonus"');
    expect(html).toMatch(/seuil: 50,\s*anonyme: 1,/);
  });
});
