// Étape 2, fonctionnalité 3 : API production, pertes, inventaire et stock du moment de l'application de scan —
// production (uuid anti-doublon, date aujourd'hui ou hier, qui a saisi), pertes (motif, doublon, anomalie si reçue
// plus de 24 h après), inventaire en deux temps (écart montré après, refus si le stock a bougé, double envoi),
// stock du moment, droits (usine, gestionnaire en secours, jeton revendeur refusé).
const crypto = require('crypto');
const { viderBase, creerUtilisateur, connecterMobile, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { StockSachetEntree, MouvementStock, Inventaire } = db;

const uuid = () => crypto.randomUUID();
const HEURE = 3600 * 1000;
const ilYa = ms => new Date(Date.now() - ms).toISOString();

let usine;
let gestionnaire;

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token };
}

const api = (methode, chemin, token, corps) => {
  const r = request(app)[methode](`/api/scan${chemin}`).set('Authorization', `Bearer ${token}`);
  return corps ? r.send(corps) : r;
};

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  usine = await connecterScan('usine');
  gestionnaire = await connecterScan('gestionnaire');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const physique = async () => (await stockEau.calculerStocks()).physique;

describe('stock du moment', () => {
  test('physique, réservé par les bons, disponible', async () => {
    await stockEau.creerBon({ origine_type: 'vente', origine_id: 1, beneficiaire: 'Client', quantite: 300, id_user: usine.user.id });
    const res = await api('get', '/stock', usine.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ physique: 5000, engage: 300, disponible: 4700 });
    expect((await api('get', '/stock', gestionnaire.token)).status).toBe(200);
  });
});

describe('production', () => {
  test('enregistrée avec qui l\'a saisie ; stock en hausse ; liste du jour avec le total', async () => {
    const res = await api('post', '/production', usine.token, { uuid: uuid(), quantite: 1200, observation: 'équipe du matin' });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('1 200');
    expect(await StockSachetEntree.findByPk(res.body.data.id)).toMatchObject({ quantite: 1200, date_production: aujourdhui(), id_user: usine.user.id, createdBy: usine.user.login });
    expect(await physique()).toBe(6200);

    const liste = await api('get', '/production', usine.token);
    expect(liste.body.total).toBe(6200);
    expect(liste.body.data).toHaveLength(2);
  });

  test('renvoyée deux fois (même uuid) : comptée une seule fois', async () => {
    const id = uuid();
    await api('post', '/production', usine.token, { uuid: id, quantite: 1000 });
    const res = await api('post', '/production', usine.token, { uuid: id, quantite: 1000 });
    expect(res.status).toBe(200);
    expect(res.body.deja_recu).toBe(true);
    expect(await physique()).toBe(6000);
  });

  test('date : aujourd\'hui ou hier ; plus ancienne ou future refusée', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    expect((await api('post', '/production', usine.token, { uuid: uuid(), quantite: 100, date_production: hier })).status).toBe(200);
    const ancienne = await api('post', '/production', usine.token, { uuid: uuid(), quantite: 100, date_production: ajouterJours(aujourdhui(), -2) });
    expect(ancienne.status).toBe(400);
    expect(ancienne.body.message).toContain('aujourd’hui ou hier');
    expect((await api('post', '/production', usine.token, { uuid: uuid(), quantite: 100, date_production: ajouterJours(aujourdhui(), 1) })).status).toBe(400);
    expect(await physique()).toBe(5100);
  });

  test('saisie hors ligne la veille, envoyée aujourd\'hui : la date de la saisie fait foi', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    const res = await api('post', '/production', usine.token, { uuid: uuid(), quantite: 100, date_production: hier, date_operation: ilYa(20 * HEURE) });
    expect(res.status).toBe(200);
  });

  test('quantité invalide ou uuid manquant : refusé', async () => {
    expect((await api('post', '/production', usine.token, { uuid: uuid(), quantite: 0 })).status).toBe(400);
    expect((await api('post', '/production', usine.token, { uuid: uuid(), quantite: 'abc' })).status).toBe(400);
    expect((await api('post', '/production', usine.token, { quantite: 100 })).status).toBe(400);
    expect(await physique()).toBe(5000);
  });

  test('le gestionnaire peut saisir en secours', async () => {
    expect((await api('post', '/production', gestionnaire.token, { uuid: uuid(), quantite: 100 })).status).toBe(200);
  });
});

describe('pertes', () => {
  test('enregistrée (source téléphone), stock en baisse, liste du jour', async () => {
    const res = await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: 30, motif: 'Sachets percés' });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('30');
    expect(await MouvementStock.findByPk(res.body.data.id)).toMatchObject({ type: 'perte', quantite: -30, source: 'mobile', id_user: usine.user.id, anomalie: false });
    expect(await physique()).toBe(4970);

    const liste = await api('get', '/pertes', usine.token);
    expect(liste.body.total).toBe(30);
    expect(liste.body.data[0]).toMatchObject({ quantite: 30, motif: 'Sachets percés', annulee: false });
  });

  test('perte annulée par l\'admin (web) : signalée, hors du total', async () => {
    const res = await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: 30, motif: 'Casse' });
    const admin = await creerUtilisateur('admin');
    await stockEau.annulerPerte({ id_mouvement: res.body.data.id, motif: 'erreur de saisie', id_user: admin.id });
    const liste = await api('get', '/pertes', usine.token);
    expect(liste.body.total).toBe(0);
    expect(liste.body.data[0].annulee).toBe(true);
  });

  test('renvoyée deux fois : comptée une seule fois', async () => {
    const id = uuid();
    await api('post', '/pertes', usine.token, { uuid: id, quantite: 30, motif: 'Casse' });
    const res = await api('post', '/pertes', usine.token, { uuid: id, quantite: 30, motif: 'Casse' });
    expect(res.body.deja_recu).toBe(true);
    expect(await physique()).toBe(4970);
  });

  test('motif obligatoire, quantité positive', async () => {
    expect((await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: 30, motif: ' ' })).status).toBe(400);
    expect((await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: -5, motif: 'Casse' })).status).toBe(400);
    expect(await physique()).toBe(5000);
  });

  test('reçue plus de 24 h après la saisie : anomalie à vérifier ; plus de 7 jours : refusée', async () => {
    const res = await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: 10, motif: 'Casse', date_operation: ilYa(30 * HEURE) });
    expect(res.body.data.anomalie).toBe(true);
    expect((await api('post', '/pertes', usine.token, { uuid: uuid(), quantite: 10, motif: 'Casse', date_operation: ilYa(8 * 24 * HEURE) })).status).toBe(400);
  });

  test('le gestionnaire peut saisir en secours', async () => {
    expect((await api('post', '/pertes', gestionnaire.token, { uuid: uuid(), quantite: 5, motif: 'Casse' })).status).toBe(200);
  });
});

describe('inventaire', () => {
  test('vérifier puis valider : écart montré après le comptage, stock ajusté', async () => {
    const v = await api('post', '/inventaire/verifier', usine.token, { stock_compte: 4980 });
    expect(v.status).toBe(200);
    expect(v.body.data).toMatchObject({ stock_compte: 4980, stock_calcule: 5000, ecart: -20 });
    expect(await Inventaire.count()).toBe(0); // vérifier n'enregistre rien

    const res = await api('post', '/inventaire/valider', usine.token, { uuid: v.body.data.uuid, stock_compte: 4980, stock_calcule: 5000, observation: 'comptage du soir' });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('-20');
    expect(await Inventaire.findOne()).toMatchObject({ stock_compte: 4980, stock_calcule: 5000, ecart: -20, id_user: usine.user.id });
    expect(await physique()).toBe(4980);
  });

  test('aucun écart : enregistré sans ajustement', async () => {
    const v = await api('post', '/inventaire/verifier', usine.token, { stock_compte: 5000 });
    const res = await api('post', '/inventaire/valider', usine.token, { uuid: v.body.data.uuid, stock_compte: 5000, stock_calcule: 5000 });
    expect(res.body.message).toContain('aucun écart');
    expect(await MouvementStock.count({ where: { type: 'ajustement' } })).toBe(0);
  });

  test('le stock a bougé depuis la vérification : refusé, il faut recompter', async () => {
    const v = await api('post', '/inventaire/verifier', usine.token, { stock_compte: 4980 });
    await api('post', '/production', usine.token, { uuid: uuid(), quantite: 100 });
    const res = await api('post', '/inventaire/valider', usine.token, { uuid: v.body.data.uuid, stock_compte: 4980, stock_calcule: 5000 });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('recomptez');
    expect(await Inventaire.count()).toBe(0);
  });

  test('validé deux fois (même uuid) : enregistré une seule fois', async () => {
    const v = await api('post', '/inventaire/verifier', usine.token, { stock_compte: 5000 });
    await api('post', '/inventaire/valider', usine.token, { uuid: v.body.data.uuid, stock_compte: 5000, stock_calcule: 5000 });
    const res = await api('post', '/inventaire/valider', usine.token, { uuid: v.body.data.uuid, stock_compte: 5000, stock_calcule: 5000 });
    expect(res.body.deja_recu).toBe(true);
    expect(await Inventaire.count()).toBe(1);
  });

  test('comptage invalide ou validation sans vérification : refusé', async () => {
    expect((await api('post', '/inventaire/verifier', usine.token, { stock_compte: -1 })).status).toBe(400);
    expect((await api('post', '/inventaire/verifier', usine.token, {})).status).toBe(400);
    expect((await api('post', '/inventaire/valider', usine.token, { stock_compte: 5000, stock_calcule: 5000 })).status).toBe(400);
  });

  test('le gestionnaire peut faire l\'inventaire en secours', async () => {
    const v = await api('post', '/inventaire/verifier', gestionnaire.token, { stock_compte: 5000 });
    expect((await api('post', '/inventaire/valider', gestionnaire.token, { uuid: v.body.data.uuid, stock_compte: 5000, stock_calcule: 5000 })).status).toBe(200);
  });
});

describe('droits', () => {
  test('un jeton de l\'application revendeur est refusé', async () => {
    const { token } = await connecterMobile();
    expect((await api('get', '/stock', token)).status).toBe(403);
    expect((await api('post', '/production', token, { uuid: uuid(), quantite: 100 })).status).toBe(403);
    expect(await physique()).toBe(5000);
  });

  test('sans jeton : refusé', async () => {
    expect((await request(app).post('/api/scan/pertes').send({ uuid: uuid(), quantite: 5, motif: 'x' })).status).toBe(401);
  });
});
