// Étape 2, fonctionnalité 9 : anomalies de l'application « BAMTI Usine » dans la page web « À vérifier » (admin) —
// conflit sur un bon (même bon servi par deux téléphones hors ligne), opération reçue plus de 24 h après le scan,
// pastille, « En retard » après 48 h, commentaire obligatoire, historique, droits, lien dans le menu Stock.
const crypto = require('crypto');
const { viderBase, connecterWeb, creerUtilisateur, request, app, MOT_DE_PASSE, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');
const { calculerCompteurs, construireMenu } = require('../../utils/menu');

const { sequelize, MouvementStock, StockSachetEntree } = db;

const uuid = () => crypto.randomUUID();
const ilYaHeures = h => new Date(Date.now() - h * 3600 * 1000).toISOString();

let admin;
let gestionnaire;
let ali;
let malan;
let bon;

async function connecterScan(nom) {
  const user = await creerUtilisateur('usine', { nom });
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token };
}

const sync = (qui, operations) =>
  request(app).post('/api/scan/sync').set('Authorization', `Bearer ${qui.token}`).send({ operations });

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  ali = await connecterScan('Ali Usine');
  malan = await connecterScan('Malan Usine');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  bon = await stockEau.creerBon({ origine_type: 'vente', origine_id: 1284, beneficiaire: 'Moussa Ali', quantite: 100, id_user: admin.user.id });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Le même bon servi par deux téléphones sans réseau : le second retrait est accepté mais en anomalie
async function doublonHorsLigne() {
  await sync(ali, [{ uuid: uuid(), type: 'enlever', code: bon.code, quantite: 100, date_operation: ilYaHeures(1) }]);
  await sync(malan, [{ uuid: uuid(), type: 'enlever', code: bon.code, quantite: 100, date_operation: ilYaHeures(1) }]);
  return MouvementStock.findOne({ where: { anomalie: true } });
}

describe('anomalies de l’application dans « À vérifier »', () => {
  test('doublon hors ligne : listé avec l’auteur, le bon, les autres retraits et la raison ; pastille', async () => {
    const anomalie = await doublonHorsLigne();
    expect(anomalie).toMatchObject({ source: 'mobile', id_user: malan.user.id });
    expect((await calculerCompteurs('admin')).aVerifier).toBe(1);

    const html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).toContain('id="tableOperations"');
    expect(html).toContain(`data-operation="${anomalie.id}"`);
    expect(html).toContain('Retrait de 100');
    expect(html).toContain('Malan Usine');
    expect(html).toContain(stockEau.formaterCode(bon.code));
    expect(html).toContain('Vente n° 1284 · Moussa Ali');
    expect(html).toMatch(/Autres retraits :\s*100 par Ali Usine/);
    expect(html).not.toContain('data-retard="1"');
  });

  test('opération reçue plus de 24 h après le scan : listée ; non vérifiée après 48 h : « En retard »', async () => {
    await sync(ali, [{ uuid: uuid(), type: 'enlever', code: bon.code, quantite: 10, date_operation: ilYaHeures(30) }]);
    const m = await MouvementStock.findOne({ where: { anomalie: true } });
    expect(m.motif).toMatch(/24 h/);
    let html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).toContain(`data-operation="${m.id}"`);
    expect(html).not.toContain('data-retard="1"');

    await sequelize.query('UPDATE mouvements_stock SET createdAt = ? WHERE id = ?', { replacements: [new Date(Date.now() - 49 * 3600 * 1000), m.id] });
    html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).toContain('data-retard="1"');
  });

  test('« Marquer vérifiée » : commentaire obligatoire, puis historique ; ne corrige pas le stock', async () => {
    const anomalie = await doublonHorsLigne();
    const physiqueAvant = (await stockEau.calculerStocks()).physique;

    let page = await pageApres(admin.agent, await admin.agent.post(`/revendeurs/verifier/operation/${anomalie.id}`).type('form').send({ commentaire: '  ' }));
    expect(page.text).toContain('commentaire obligatoire');
    expect((await anomalie.reload()).anomalie_verifiee_par).toBeNull();

    page = await pageApres(admin.agent, await admin.agent.post(`/revendeurs/verifier/operation/${anomalie.id}`).type('form').send({ commentaire: 'Doublon : 100 sachets à récupérer chez le client' }));
    expect(page.text).toContain('marquée comme vérifiée');
    expect(await anomalie.reload()).toMatchObject({ anomalie_verifiee_par: admin.user.id, anomalie_commentaire: 'Doublon : 100 sachets à récupérer chez le client' });
    expect(anomalie.anomalie_verifiee_le).not.toBeNull();
    expect((await stockEau.calculerStocks()).physique).toBe(physiqueAvant);
    expect((await calculerCompteurs('admin')).aVerifier).toBe(0);

    page = await admin.agent.get('/revendeurs/verifier');
    expect(page.text).not.toContain('id="tableOperations"');
    expect(page.text).toContain('id="historiqueVerifications"');
    expect(page.text).toContain('Doublon : 100 sachets à récupérer chez le client');

    // Deuxième vérification refusée
    page = await pageApres(admin.agent, await admin.agent.post(`/revendeurs/verifier/operation/${anomalie.id}`).type('form').send({ commentaire: 'encore' }));
    expect(page.text).toContain('déjà été vérifiée');
  });

  test('seulement les anomalies venues du téléphone (pas les retraits normaux ni les opérations du web)', async () => {
    await sync(ali, [{ uuid: uuid(), type: 'enlever', code: bon.code, quantite: 20, date_operation: ilYaHeures(1) }]); // normal
    const web = await stockEau.enlever({ code: bon.code, quantite: 10, id_user: admin.user.id });
    await web.mouvement.update({ anomalie: true }); // anomalie hors application (ex. retour du soir) : autre partie
    expect((await calculerCompteurs('admin')).aVerifier).toBe(0);
    const html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).not.toContain('id="tableOperations"');
    expect(html).toContain('Aucune opération de l\'application à vérifier.');
    const res = await pageApres(admin.agent, await admin.agent.post(`/revendeurs/verifier/operation/${web.mouvement.id}`).type('form').send({ commentaire: 'x' }));
    expect(res.text).toContain('Anomalie introuvable');
  });

  test('admin seul : le gestionnaire n’a ni la page, ni la vérification, ni la pastille', async () => {
    const anomalie = await doublonHorsLigne();
    expect((await gestionnaire.agent.get('/revendeurs/verifier')).status).toBe(302);
    const res = await gestionnaire.agent.post(`/revendeurs/verifier/operation/${anomalie.id}`).type('form').send({ commentaire: 'x' });
    expect(res.headers.location).toBe('/dashboard/index');
    expect((await anomalie.reload()).anomalie_verifiee_par).toBeNull();
    expect((await calculerCompteurs('gestionnaire')).aVerifier).toBeUndefined();
  });

  test('lien « À vérifier » aussi dans le menu Stock (même page, même pastille)', async () => {
    await doublonHorsLigne();
    const compteurs = await calculerCompteurs('admin');
    const menu = JSON.stringify(construireMenu({ profil: 'admin', chemin: '/dashboard/index', compteurs }));
    expect(menu.match(/\/revendeurs\/verifier/g)).toHaveLength(2);
  });
});
