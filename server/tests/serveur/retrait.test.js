// Stock réel : écran web « Retrait » (/retrait) — recherche du bon, retrait, retour, double envoi, droits.
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { BonEnlevement, MouvementStock, Vente } = db;

let gestionnaire;
let client;

beforeEach(async () => {
  await viderBase();
  gestionnaire = await connecterWeb('gestionnaire');
  client = await creerClient();
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Bon d'une vente de 100 sachets (sans passer par l'écran de vente)
function creerBon(quantite = 100) {
  return stockEau.creerBon({ origine_type: 'vente', origine_id: 1, id_client: client.id, beneficiaire: 'Ali Moussa', quantite, id_user: gestionnaire.user.id });
}

function enlever(agent, champs) {
  return agent.post('/retrait/enlever').type('form').send(champs);
}

// Ce que tape le lecteur réglé en QWERTY sur un PC AZERTY
const enAzerty = code => code.split('').map(c => '&é"\'(-è_çà'['1234567890'.indexOf(c)]).join('');

describe('droits', () => {
  test.each(['admin', 'gestionnaire', 'magasinier'])('%s ouvre la page', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/retrait/index')).status).toBe(200);
  });

  test.each(['caissier', 'visualisation'])('%s est refusé', async (profil) => {
    const u = await connecterWeb(profil);
    const res = await u.agent.get('/retrait/index');
    expect(res.status).toBe(302);
    const bon = await creerBon();
    await enlever(u.agent, { code: bon.code, quantite: 10 });
    expect(await MouvementStock.count()).toBe(0);
  });

  test('lien du menu affiché seulement quand le stock réel est activé', async () => {
    STOCK.bonsActifs = false;
    expect((await gestionnaire.agent.get('/')).text).not.toContain('href="/retrait/index"');
    STOCK.bonsActifs = true;
    expect((await gestionnaire.agent.get('/')).text).toContain('href="/retrait/index"');
  });
});

describe('recherche du bon', () => {
  test.each([
    ['code exact', c => c],
    ['avec espace', c => `${c.slice(0, 5)} ${c.slice(5)}`],
    ['avec tiret', c => `${c.slice(0, 5)}-${c.slice(5)}`],
    ['lecteur en AZERTY', c => enAzerty(c)],
  ])('%s : le bon est trouvé', async (_libelle, transformer) => {
    const bon = await creerBon();
    const page = await gestionnaire.agent.get('/retrait/index').query({ code: transformer(bon.code) });
    expect(page.status).toBe(200);
    expect(page.text).toContain(stockEau.formaterCode(bon.code));
    expect(page.text).toContain('Ali Moussa');
    expect(page.text).toContain('Remettre les sachets');
  });

  test('code inconnu', async () => {
    const page = await gestionnaire.agent.get('/retrait/index').query({ code: '1111111111' });
    expect(page.text).toContain('Bon introuvable');
  });
});

describe('retrait', () => {
  test('retrait partiel : bon « partiel », mouvement web, stock physique en baisse', async () => {
    const bon = await creerBon();
    const avant = (await stockEau.calculerStocks()).physique;
    const res = await enlever(gestionnaire.agent, { code: bon.code, quantite: 30 });
    expect(res.headers.location).toBe(`/retrait/index?code=${bon.code}`);
    await bon.reload();
    expect(bon).toMatchObject({ quantite_enlevee: 30, statut: 'partiel' });
    const m = await MouvementStock.findOne();
    expect(m).toMatchObject({ type: 'enlevement', quantite: -30, source: 'web', id_user: gestionnaire.user.id, id_bon: bon.id });
    expect((await stockEau.calculerStocks()).physique).toBe(avant - 30);
  });

  test('retrait du reste : bon soldé, la page refuse un nouveau retrait', async () => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 100 });
    await bon.reload();
    expect(bon.statut).toBe('solde');
    const page = await gestionnaire.agent.get('/retrait/index').query({ code: bon.code });
    expect(page.text).toContain('déjà été entièrement retiré');
    expect(page.text).not.toContain('Remettre les sachets');
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 1 });
    expect(await MouvementStock.count()).toBe(1);
  });

  test('plus que le reste : refusé', async () => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 101 });
    await bon.reload();
    expect(bon.quantite_enlevee).toBe(0);
    expect(await MouvementStock.count()).toBe(0);
  });

  test.each([['zéro', 0], ['négatif', -5], ['décimal', 2.5], ['vide', '']])('quantité %s : refusée', async (_l, quantite) => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite });
    expect(await MouvementStock.count()).toBe(0);
  });

  test('bon annulé : refusé', async () => {
    const bon = await creerBon();
    await stockEau.annulerBon(bon.id);
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 10 });
    expect(await MouvementStock.count()).toBe(0);
  });

  test('formulaire envoyé deux fois (même uuid) : compté une seule fois', async () => {
    const bon = await creerBon();
    const uuid = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 30, uuid });
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 30, uuid });
    await bon.reload();
    expect(bon.quantite_enlevee).toBe(30);
    expect(await MouvementStock.count()).toBe(1);
  });

  test('la page propose un uuid différent à chaque affichage', async () => {
    const bon = await creerBon();
    const extraire = html => (html.match(/name="uuid" value="([0-9a-f-]{36})"/) || [])[1];
    const a = extraire((await gestionnaire.agent.get('/retrait/index').query({ code: bon.code })).text);
    const b = extraire((await gestionnaire.agent.get('/retrait/index').query({ code: bon.code })).text);
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  test('« Mes retraits du jour » liste le retrait', async () => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 30 });
    const page = await gestionnaire.agent.get('/retrait/index');
    expect(page.text).toContain('Mes retraits du jour');
    expect(page.text).toContain(`/retrait/index?code=${bon.code}`);
  });
});

describe('retour', () => {
  test('retour : le bon retrouve son reste, le stock remonte', async () => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 100 });
    const avant = (await stockEau.calculerStocks()).physique;
    await gestionnaire.agent.post('/retrait/retour').type('form').send({ code: bon.code, quantite: 40, motif: 'client absent' });
    await bon.reload();
    expect(bon).toMatchObject({ quantite_enlevee: 60, statut: 'partiel' });
    const retour = await MouvementStock.findOne({ where: { type: 'retour' } });
    expect(retour).toMatchObject({ quantite: 40, motif: 'client absent', source: 'web' });
    expect((await stockEau.calculerStocks()).physique).toBe(avant + 40);
  });

  test('retour supérieur à ce qui a été retiré : refusé', async () => {
    const bon = await creerBon();
    await enlever(gestionnaire.agent, { code: bon.code, quantite: 20 });
    await gestionnaire.agent.post('/retrait/retour').type('form').send({ code: bon.code, quantite: 21 });
    await bon.reload();
    expect(bon.quantite_enlevee).toBe(20);
    expect(await MouvementStock.count({ where: { type: 'retour' } })).toBe(0);
  });
});

describe('enchaînement complet avec une vente', () => {
  test('vente → retrait → annulation refusée → retour → annulation acceptée', async () => {
    STOCK.bonsActifs = true;
    const admin = await connecterWeb('admin');
    await admin.agent.post('/ventes/createOrUpdate').type('form').send({
      id_client: client.id, type_vente: 'usine', quantite: 50, prix_unitaire: 25, type_paiement: 'total', date_vente: aujourdhui(),
    });
    const vente = await Vente.findOne();
    const bon = await BonEnlevement.findOne({ where: { origine_type: 'vente', origine_id: vente.id } });

    await enlever(gestionnaire.agent, { code: bon.code, quantite: 50 });
    await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'erreur' });
    expect(await Vente.count()).toBe(1);

    await admin.agent.post('/retrait/retour').type('form').send({ code: bon.code, quantite: 50 });
    await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'erreur' });
    expect(await Vente.count()).toBe(0);
    await bon.reload();
    expect(bon.statut).toBe('annule');
  });
});
