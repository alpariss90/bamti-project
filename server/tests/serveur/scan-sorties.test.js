// Sorties chauffeur, fonctionnalité 5 : API de l'application BAMTI Usine (/api/scan/sorties) — liste (à charger
// aujourd'hui, en ville), lecture par le numéro du bon, chargement en totalité, retour, refus, droits ;
// bon de sortie signalé (est_sortie) dans la lecture d'un bon et la copie hors ligne, refusé par l'envoi groupé.
const crypto = require('crypto');
const { viderBase, creerUtilisateur, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const sc = require('../../services/sortiesChauffeur');
const STOCK = require('../../config/stock');

const { BonEnlevement, StockSachetEntree } = db;

let usine;
let gestionnaire;
let admin;

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token, droits: res.body.droits };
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
  admin = await creerUtilisateur('admin');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});
afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

async function nouvelle(quantite = 600) {
  const s = await sc.creer({ quantite, chauffeur: 'Issa', immatriculation: 'AB 1', id_user: admin.id });
  return { sortie: s, code: (await BonEnlevement.findByPk(s.id_bon)).code };
}

test('droits de l’application : sorties.charger et sorties.retour pour l’usine seulement', () => {
  expect(usine.droits).toEqual(expect.arrayContaining(['sorties.charger', 'sorties.retour']));
  expect(gestionnaire.droits).not.toContain('sorties.charger');
  expect(gestionnaire.droits).not.toContain('sorties.retour');
});

test('parcours : liste → lecture → charger → en ville → retour → plus rien à faire', async () => {
  const { sortie, code } = await nouvelle(600);
  const avant = (await stockEau.calculerStocks()).physique;

  let r = await api('get', '/sorties', usine.token);
  expect(r.status).toBe(200);
  expect(r.body.a_charger).toEqual([expect.objectContaining({ id: sortie.id, code, chauffeur: 'Issa', quantite: 600, a_charger: true })]);
  expect(r.body.en_ville).toEqual([]);

  r = await api('get', `/sorties/${code}`, usine.token);
  expect(r.body.data).toMatchObject({ id: sortie.id, statut: 'autorisee', a_charger: true, retour_a_faire: false, raison: null });

  r = await api('post', '/sorties/charger', usine.token, { code, uuid: crypto.randomUUID() });
  expect(r.status).toBe(200);
  expect(r.body.message).toContain(`Sortie n° ${sortie.id} chargée : 600 sachets remis à Issa (AB 1)`);
  expect(r.body.data).toMatchObject({ statut: 'chargee', retour_a_faire: true });
  expect(avant - (await stockEau.calculerStocks()).physique).toBe(600);

  r = await api('post', '/sorties/charger', usine.token, { code });
  expect(r.status).toBe(400);
  expect(r.body.message).toContain('déjà été chargée');

  r = await api('get', '/sorties', usine.token);
  expect(r.body.a_charger).toEqual([]);
  expect(r.body.en_ville.map(s => s.id)).toEqual([sortie.id]);

  r = await api('post', '/sorties/retour', usine.token, { code, ramene: 601 });
  expect(r.status).toBe(400);
  expect(r.body.message).toContain('il ne peut pas en ramener 601');

  r = await api('post', '/sorties/retour', usine.token, { code, ramene: 150, commentaire: 'rentré tard', uuid: crypto.randomUUID() });
  expect(r.status).toBe(200);
  expect(r.body.message).toContain('150 sachet(s) ramené(s)');
  expect(r.body.data).toMatchObject({ statut: 'rentree', ramene: 150, consomme: 450, raison: 'Retour déjà fait : le bureau répartit les ventes.' });
  expect(avant - (await stockEau.calculerStocks()).physique).toBe(450);
  expect((await BonEnlevement.findByPk(sortie.id_bon)).statut).toBe('cloture');
  expect((await api('get', '/sorties', usine.token)).body.en_ville).toEqual([]);
});

test('raisons : annulée, jour passé ; bon qui n’est pas une sortie → 404', async () => {
  const { sortie, code } = await nouvelle(10);
  await sc.annuler({ id_sortie: sortie.id, id_user: admin.id });
  let r = await api('get', `/sorties/${code}`, usine.token);
  expect(r.body.data).toMatchObject({ a_charger: false, raison: expect.stringContaining('annulée') });

  const ancienne = await nouvelle(10);
  await ancienne.sortie.update({ date_sortie: '2026-01-02' });
  r = await api('get', `/sorties/${ancienne.code}`, usine.token);
  expect(r.body.data.raison).toContain('prévue le 02/01/2026');
  expect((await api('get', '/sorties', usine.token)).body.a_charger).toEqual([]);
  r = await api('post', '/sorties/charger', usine.token, { code: ancienne.code });
  expect(r.status).toBe(400);
  expect(r.body.message).toContain('elle ne se charge plus');

  const autre = await stockEau.creerBon({ origine_type: 'vente', origine_id: 1, quantite: 5, beneficiaire: 'X', id_user: admin.id });
  r = await api('get', `/sorties/${autre.code}`, usine.token);
  expect(r.status).toBe(404);
});

test('gestionnaire : consulte, mais ne charge pas et ne fait pas le retour', async () => {
  const { code } = await nouvelle(10);
  expect((await api('get', '/sorties', gestionnaire.token)).status).toBe(200);
  expect((await api('post', '/sorties/charger', gestionnaire.token, { code })).status).toBe(403);
  expect((await api('post', '/sorties/retour', gestionnaire.token, { code, ramene: 0 })).status).toBe(403);
});

test('bon de sortie : est_sortie dans la lecture et la copie hors ligne ; retrait ordinaire et envoi groupé refusés', async () => {
  const { code } = await nouvelle(20);
  expect((await api('get', `/bons/${code}`, usine.token)).body.data.est_sortie).toBe(true);
  const copie = (await api('get', '/bons-ouverts', usine.token)).body.data;
  expect(copie.find(b => b.code === code)).toMatchObject({ est_sortie: true, est_revendeur: false });

  let r = await api('post', '/bons/enlever', usine.token, { code, quantite: 5, uuid: crypto.randomUUID() });
  expect(r.status).toBe(400);
  r = await api('post', '/sync', usine.token, { operations: [{ uuid: crypto.randomUUID(), type: 'enlever', code, quantite: 5, date_operation: new Date().toISOString() }] });
  expect(r.body.resultats.erreurs).toHaveLength(1);
  expect(r.body.resultats.erreurs[0].message).toContain('Sorties chauffeur');
});
