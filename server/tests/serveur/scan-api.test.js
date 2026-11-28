// Étape 2, fonctionnalité 1 : API de l'application de scan (/api/scan) — connexion (usine, gestionnaire), sécurité
// croisée avec l'application revendeur, lecture d'un bon, retrait / retour (usine seule), bons ouverts, envoi groupé
// hors ligne (anomalies, doublons, erreurs), heure de l'opération, opérations du jour.
const crypto = require('crypto');
const { viderBase, creerUtilisateur, creerClient, connecterMobile, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { MouvementStock, StockSachetEntree, User } = db;

const uuid = () => crypto.randomUUID();
const ilYa = ms => new Date(Date.now() - ms).toISOString();
const HEURE = 3600 * 1000;

let usine;
let gestionnaire;
let client;

async function connecterScan(profil, extra = {}) {
  const user = await creerUtilisateur(profil, extra);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, res, token: res.body.token };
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
  client = await creerClient({ nom: 'Moussa', prenom: 'Ali', telephone: '96112233' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const creerBon = (quantite = 100) => stockEau.creerBon({ origine_type: 'vente', origine_id: 12, id_client: client.id, beneficiaire: 'Moussa Ali', quantite, id_user: usine.user.id });

describe('connexion', () => {
  test('usine : connectée, avec ses droits (sortie de sachets comprise)', () => {
    expect(usine.res.status).toBe(200);
    expect(usine.res.body.user.profil).toBe('usine');
    expect(usine.res.body.droits).toEqual(expect.arrayContaining(['scan.consulter', 'stock.scanner', 'journees_revendeur.charger', 'journees_revendeur.retour', 'stock_sachet.produire', 'stock.perte', 'stock.inventaire']));
  });

  test('gestionnaire : connecté, sans sortie de sachets (secours : production, pertes, inventaire)', () => {
    expect(gestionnaire.res.status).toBe(200);
    expect(gestionnaire.res.body.droits.sort()).toEqual(['scan.consulter', 'stock.inventaire', 'stock.perte', 'stock_sachet.produire'].sort());
  });

  test.each(['revendeur', 'magasinier', 'admin', 'caissier'])('%s : refusé', async (profil) => {
    const { res } = await connecterScan(profil);
    expect(res.status).toBe(403);
    expect(res.body.token).toBeUndefined();
  });

  test('compte désactivé ou mauvais mot de passe : refusé', async () => {
    expect((await connecterScan('usine', { isActive: false })).res.status).toBe(403);
    const u = await creerUtilisateur('usine');
    expect((await request(app).post('/api/scan/auth/login').send({ login: u.login, password: 'faux' })).status).toBe(401);
  });

  test('compte désactivé après la connexion : le jeton ne sert plus', async () => {
    await User.update({ isActive: false }, { where: { id: usine.user.id } });
    expect((await api('get', '/bons-ouverts', usine.token)).status).toBe(403);
  });
});

describe('sécurité croisée', () => {
  test('sans jeton : refusé', async () => {
    expect((await request(app).get('/api/scan/bons-ouverts')).status).toBe(401);
  });

  test('un jeton de scan est refusé sur l\'application revendeur', async () => {
    const res = await request(app).get('/api/mobile/journee').set('Authorization', `Bearer ${usine.token}`);
    expect(res.status).toBe(403);
    const sync = await request(app).post('/api/mobile/sync').set('Authorization', `Bearer ${usine.token}`).send({ clients: [], ventes: [], paiements: [] });
    expect(sync.status).toBe(403);
  });

  test('un jeton de revendeur est refusé sur l\'application de scan', async () => {
    const mobile = await connecterMobile();
    expect((await api('get', '/bons-ouverts', mobile.token)).status).toBe(403);
  });
});

describe('lire un bon', () => {
  test('détail : origine, client, téléphone, dû, reste, historique', async () => {
    const bon = await creerBon(100);
    await stockEau.enlever({ id_bon: bon.id, quantite: 30, id_user: usine.user.id });
    const res = await api('get', `/bons/${stockEau.formaterCode(bon.code)}`, gestionnaire.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      code: bon.code, origine: 'Vente n° 12', beneficiaire: 'Moussa Ali', telephone: '96112233',
      quantite_due: 100, quantite_enlevee: 30, reste: 70, statut: 'partiel', est_revendeur: false,
    });
    expect(res.body.data.dernier_retrait).toMatchObject({ quantite: 30 });
    expect(res.body.data.historique).toHaveLength(1);
  });

  test('bon inconnu : 404', async () => {
    expect((await api('get', '/bons/1111111111', usine.token)).status).toBe(404);
  });

  test('bon d\'un revendeur : signalé comme tel', async () => {
    const rev = await creerUtilisateur('revendeur');
    const { chargement } = await jr.demander({ id_revendeur: rev.id, quantite: 500 });
    await jr.valider({ id_chargement: chargement.id, quantite: 500, bonus: 20, id_user: gestionnaire.user.id });
    const bon = await db.BonEnlevement.findByPk((await chargement.reload()).id_bon);
    expect((await api('get', `/bons/${bon.code}`, usine.token)).body.data).toMatchObject({ est_revendeur: true, origine_type: 'revendeur' });
  });
});

describe('retrait et retour en ligne', () => {
  test('l\'usine remet des sachets : mouvement « mobile », stock en baisse', async () => {
    const bon = await creerBon(100);
    const res = await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 40, uuid: uuid() });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ quantite_enlevee: 40, reste: 60, statut: 'partiel' });
    expect(await MouvementStock.findOne()).toMatchObject({ type: 'enlevement', quantite: -40, source: 'mobile', id_user: usine.user.id, anomalie: false });
    expect((await stockEau.calculerStocks()).physique).toBe(4960);
  });

  test('le gestionnaire ne fait pas sortir de sachets', async () => {
    const bon = await creerBon(100);
    expect((await api('post', '/bons/enlever', gestionnaire.token, { code: bon.code, quantite: 10, uuid: uuid() })).status).toBe(403);
    expect((await api('post', '/bons/retourner', gestionnaire.token, { code: bon.code, quantite: 10, uuid: uuid() })).status).toBe(403);
    expect(await MouvementStock.count()).toBe(0);
  });

  test('même uuid envoyé deux fois : compté une seule fois', async () => {
    const bon = await creerBon(100);
    const u = uuid();
    await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 40, uuid: u });
    const res = await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 40, uuid: u });
    expect(res.body.deja_enregistre).toBe(true);
    expect(await MouvementStock.count()).toBe(1);
  });

  test('en ligne, un dépassement est refusé (message clair)', async () => {
    const bon = await creerBon(100);
    const res = await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 101, uuid: uuid() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/ne reste que 100/);
  });

  test('retour de sachets avec motif', async () => {
    const bon = await creerBon(100);
    await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 50, uuid: uuid() });
    const res = await api('post', '/bons/retourner', usine.token, { code: bon.code, quantite: 20, motif: 'client absent', uuid: uuid() });
    expect(res.body.data).toMatchObject({ quantite_enlevee: 30, reste: 70 });
    expect(await MouvementStock.findOne({ where: { type: 'retour' } })).toMatchObject({ quantite: 20, motif: 'client absent', source: 'mobile' });
  });

  test('retour sans motif : refusé, en ligne comme dans l\'envoi groupé (Étape 2 F5)', async () => {
    const bon = await creerBon(100);
    await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 50, uuid: uuid() });
    const res = await api('post', '/bons/retourner', usine.token, { code: bon.code, quantite: 20, motif: '  ', uuid: uuid() });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('motif du retour');

    const sync = await api('post', '/sync', usine.token, { operations: [{ uuid: uuid(), type: 'retourner', code: bon.code, quantite: 5 }] });
    expect(sync.body.resultats.erreurs[0].message).toContain('motif du retour');
    expect(await MouvementStock.count({ where: { type: 'retour' } })).toBe(0);
  });
});

describe('hors ligne : copie des bons et envoi groupé', () => {
  test('bons ouverts : seulement les ouverts et partiels ; réservé à l\'usine', async () => {
    const ouvert = await creerBon(100);
    const solde = await creerBon(10);
    await stockEau.enlever({ id_bon: solde.id, quantite: 10, id_user: usine.user.id });
    const res = await api('get', '/bons-ouverts', usine.token);
    expect(res.body.data.map(b => b.code)).toEqual([ouvert.code]);
    expect(res.body.data[0]).toMatchObject({ reste: 100, est_revendeur: false });
    expect((await api('get', '/bons-ouverts', gestionnaire.token)).status).toBe(403);
  });

  test('envoi groupé : accepté, conflit en anomalie (jamais refusé), doublon, erreurs', async () => {
    const bon = await creerBon(50);
    const a = uuid(); const b = uuid();
    const res = await api('post', '/sync', usine.token, { operations: [
      { uuid: a, type: 'enlever', code: bon.code, quantite: 50, date_operation: ilYa(HEURE) },
      { uuid: b, type: 'enlever', code: bon.code, quantite: 10, date_operation: ilYa(HEURE / 2) }, // bon déjà soldé : les sachets sont partis
      { uuid: a, type: 'enlever', code: bon.code, quantite: 50, date_operation: ilYa(HEURE) },     // renvoi
      { uuid: uuid(), type: 'enlever', code: '1111111111', quantite: 5 },                           // bon inconnu
      { uuid: uuid(), type: 'vider', code: bon.code, quantite: 5 },                                 // type inconnu
      { type: 'enlever', code: bon.code, quantite: 5 },                                             // sans uuid
    ] });
    const r = res.body.resultats;
    expect(r.acceptes).toEqual([a, b, a]);
    expect(r.deja_recus).toBe(1);
    expect(r.anomalies.map(x => x.uuid)).toEqual([b]);
    expect(r.erreurs).toHaveLength(3);
    expect(await MouvementStock.count()).toBe(2);
    expect(await MouvementStock.count({ where: { anomalie: true } })).toBe(1);
  });
});

describe('heure de l\'opération', () => {
  test('dans le futur : refusée', async () => {
    const bon = await creerBon(100);
    const res = await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 10, uuid: uuid(), date_operation: new Date(Date.now() + 10 * 60000).toISOString() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/futur/);
  });

  test('arrivée plus de 24 h après le scan : acceptée mais en anomalie ; plus de 7 jours : refusée', async () => {
    const bon = await creerBon(100);
    const res = await api('post', '/sync', usine.token, { operations: [
      { uuid: uuid(), type: 'enlever', code: bon.code, quantite: 10, date_operation: ilYa(30 * HEURE) },
      { uuid: uuid(), type: 'enlever', code: bon.code, quantite: 10, date_operation: ilYa(8 * 24 * HEURE) },
    ] });
    expect(res.body.resultats.anomalies).toHaveLength(1);
    expect(res.body.resultats.anomalies[0].raison).toMatch(/24 h/);
    expect(res.body.resultats.erreurs[0].message).toMatch(/7 jours/);
    expect(await MouvementStock.count()).toBe(1);
  });
});

describe('mes opérations du jour', () => {
  test('les opérations de la personne connectée seulement', async () => {
    const bon = await creerBon(100);
    await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 10, uuid: uuid() });
    const autre = await connecterScan('usine');
    await api('post', '/bons/enlever', autre.token, { code: bon.code, quantite: 5, uuid: uuid() });
    const res = await api('get', '/mes-operations', usine.token);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ type: 'enlevement', quantite: 10, bon: { code: bon.code, beneficiaire: 'Moussa Ali' } });
    expect((await api('get', '/mes-operations', gestionnaire.token)).status).toBe(200);
  });

  test('la production saisie par la personne y figure aussi (la plus récente en premier)', async () => {
    const bon = await creerBon(100);
    await api('post', '/bons/enlever', usine.token, { code: bon.code, quantite: 10, uuid: uuid() });
    await new Promise(r => setTimeout(r, 1100)); // dates à la seconde près en base
    const u = uuid();
    await api('post', '/production', usine.token, { uuid: u, quantite: 1500, observation: 'machine 2' });
    const autre = await connecterScan('usine');
    await api('post', '/production', autre.token, { uuid: uuid(), quantite: 900 });
    const res = await api('get', '/mes-operations', usine.token);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toMatchObject({ uuid: u, type: 'production', quantite: 1500, motif: 'machine 2', anomalie: false, bon: null });
    expect(res.body.data[1].type).toBe('enlevement');
  });
});

describe('heure du serveur (contrôle de l’horloge de la tablette)', () => {
  const { decalageMinutes } = require('../../middleware/heureServeur');

  test('connexion, réponses et erreurs portent l’heure du serveur et le fuseau de Niamey (UTC+1)', async () => {
    const avant = Date.now();
    const user = await creerUtilisateur('usine');
    const login = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
    expect(login.status).toBe(200);
    expect(Math.abs(Date.parse(login.body.heure_serveur) - avant)).toBeLessThan(60000);
    expect(login.body.fuseau_minutes).toBe(60);

    const refus = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: 'faux' });
    expect(refus.status).toBe(401);
    expect(refus.body.heure_serveur).toBeDefined();

    const sansJeton = await request(app).get('/api/scan/mes-operations');
    expect(sansJeton.status).toBe(401);
    expect(sansJeton.body.fuseau_minutes).toBe(60);
  });

  test('écart d’un fuseau avec UTC', () => {
    const date = new Date('2026-11-26T10:00:00Z');
    expect(decalageMinutes('Africa/Niamey', date)).toBe(60);
    expect(decalageMinutes('UTC', date)).toBe(0);
    expect(decalageMinutes('Asia/Kolkata', date)).toBe(330);
  });
});
