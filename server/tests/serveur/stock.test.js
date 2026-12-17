// Stock d'eau : production, sortie à la vente, restitution à l'annulation, affichage dans le menu,
// et règles du futur stock réel (services/stockEau.js, script scripts/testStockEau.js).
const { execFileSync } = require('child_process');
const path = require('path');
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const { calculerStock } = require('../../controllers/stockSachetController');

const { Vente, StockSachetEntree } = db;

let admin;
let usine;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  usine = await connecterWeb('usine');
  client = await creerClient();
});

afterAll(fermer);

// La production est enregistrée par l'usine (le gestionnaire en secours ; l'admin consulte)
const produire = (quantite) => usine.agent.post('/stock-sachet/create').type('form')
  .send({ quantite, date_production: aujourdhui(), observation: 'test' });

test('production enregistrée : le stock augmente', async () => {
  await produire(1000);
  expect(await calculerStock()).toBe(1000);
});

test.each([['0'], ['-5'], ['']])('production refusée : quantité « %s »', async (quantite) => {
  await produire(quantite);
  expect(await StockSachetEntree.count()).toBe(0);
});

test('vente puis annulation : le stock baisse puis revient', async () => {
  await produire(1000);
  await admin.agent.post('/ventes/createOrUpdate').type('form').send({
    id_client: client.id, type_vente: 'usine', quantite: 300, bonus: 0, prix_unitaire: 25, type_paiement: 'total', date_vente: aujourdhui(),
  });
  expect(await calculerStock()).toBe(700);
  const vente = await Vente.findOne();
  await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'test' });
  expect(await calculerStock()).toBe(1000);
});

test('le menu affiche le stock d\'eau', async () => {
  await produire(1234);
  const page = await admin.agent.get('/stock-sachet/index');
  expect(page.text).toMatch(/Stock d.eau : 1[\s\u00a0\u202f]234 sachets/);
});

test('règles du stock réel (scripts/testStockEau.js) : 0 échec', () => {
  const sortie = execFileSync(process.execPath, [path.join(__dirname, '../../scripts/testStockEau.js')], {
    env: { ...process.env, NODE_ENV: 'test' },
    encoding: 'utf8',
  });
  expect(sortie).toMatch(/ 0 échec\(s\)/);
});

// ── Stock réel : les 3 chiffres (fonctionnalité 5) ──────────────────────────────
describe('stock réel : physique, engagé, disponible', () => {
  const STOCK = require('../../config/stock');
  const stockEau = require('../../services/stockEau');
  const { BonEnlevement } = db;
  const ESPACE = '[\\s\\u00a0\\u202f]'; // séparateur des milliers (fr-FR)
  const nombre = n => new Intl.NumberFormat('fr-FR').format(n).replace(/[\s  ]/g, ESPACE);

  const vendre = (quantite) => admin.agent.post('/ventes/createOrUpdate').type('form').send({
    id_client: client.id, type_vente: 'usine', quantite, bonus: 0, prix_unitaire: 25, type_paiement: 'total', date_vente: aujourdhui(),
  });

  afterEach(() => { STOCK.bonsActifs = false; });

  test('avant la bascule : un seul chiffre, identique à l\'ancien calcul, pas de « Disponible » ni de 3 cartes', async () => {
    await produire(1000);
    await vendre(300);
    expect(await calculerStock()).toBe(700);
    const page = await admin.agent.get('/stock-sachet/index');
    expect(page.text).toMatch(/Stock d.eau : 700 sachets/);
    expect(page.text).not.toContain('Disponible :');
    expect(page.text).not.toContain('id="troisChiffres"');
  });

  test('vente : l\'engagé monte, le disponible baisse, le physique ne bouge pas', async () => {
    STOCK.bonsActifs = true;
    await produire(1000);
    await vendre(300);
    expect(await stockEau.calculerStocks()).toEqual({ physique: 1000, engage: 300, disponible: 700 });
  });

  test('retrait puis retour : physique et engagé bougent ensemble, le disponible ne change pas', async () => {
    STOCK.bonsActifs = true;
    await produire(1000);
    await vendre(300);
    const bon = await BonEnlevement.findOne();
    await stockEau.enlever({ id_bon: bon.id, quantite: 100, id_user: admin.user.id });
    expect(await stockEau.calculerStocks()).toEqual({ physique: 900, engage: 200, disponible: 700 });
    await stockEau.retourner({ id_bon: bon.id, quantite: 40, id_user: admin.user.id });
    expect(await stockEau.calculerStocks()).toEqual({ physique: 940, engage: 240, disponible: 700 });
    // Le stock du menu suit maintenant les retraits et les retours
    expect(await calculerStock()).toBe(940);
  });

  test('perte et inventaire comptent dans le physique', async () => {
    STOCK.bonsActifs = true;
    await produire(1000);
    await stockEau.enregistrerPerte({ quantite: 50, motif: 'sachets percés', id_user: admin.user.id });
    await stockEau.enregistrerInventaire({ stock_compte: 940, id_user: admin.user.id });
    const d = await stockEau.detailStocks();
    expect(d).toMatchObject({ physique: 940, entrees: 1000, sortiesAncien: 0 });
    expect(d.mouvements).toEqual({ enlevement: 0, retour: 0, perte: -50, ajustement: -10 });
  });

  test('détail de l\'engagé par origine', async () => {
    STOCK.bonsActifs = true;
    await vendre(300);
    await vendre(200);
    await stockEau.creerBon({ origine_type: 'reservation', quantite: 150, id_user: admin.user.id });
    const d = await stockEau.detailStocks();
    expect(d.engageParOrigine).toEqual([
      { origine_type: 'vente', nb_bons: 2, reste: 500 },
      { origine_type: 'reservation', nb_bons: 1, reste: 150 },
    ]);
    expect(d.engage).toBe(650);
  });

  test('menu et page Production affichent les 3 chiffres', async () => {
    STOCK.bonsActifs = true;
    await produire(1000);
    await vendre(300);
    const page = await admin.agent.get('/stock-sachet/index');
    expect(page.text).toMatch(new RegExp(`Stock d.eau : ${nombre(1000)} sachets`));
    expect(page.text).toMatch(/Disponible : 700 sachets/);
    expect(page.text).toContain('id="troisChiffres"');
    expect(page.text).toContain('Stock engagé');
    expect(page.text).not.toContain('id="alerteDisponible"');
  });

  test('le caissier voit aussi le disponible dans le menu', async () => {
    STOCK.bonsActifs = true;
    await produire(1000);
    await vendre(300);
    const caissier = await connecterWeb('caissier');
    const page = await caissier.agent.get('/ventes/index/caissier');
    expect(page.text).toMatch(/Disponible : 700 sachets/);
  });

  test('disponible négatif : alerte en rouge', async () => {
    STOCK.bonsActifs = true;
    await produire(100);
    await vendre(300);
    const page = await admin.agent.get('/stock-sachet/index');
    expect(page.text).toContain('id="alerteDisponible"');
    expect(page.text).toMatch(/Disponible : -200 sachets/);
  });
});
