// Stock réel : pertes et casse (/pertes) — saisie, refus, double envoi, historique et totaux, annulation par l'admin, droits.
const { viderBase, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { MouvementStock, StockSachetEntree } = db;

let gestionnaire;

beforeEach(async () => {
  await viderBase();
  gestionnaire = await connecterWeb('gestionnaire');
  await StockSachetEntree.create({ quantite: 1000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Les actions suivent la redirection comme un navigateur (le message affiché est consommé)
async function declarer(agent, champs) {
  return pageApres(agent, await agent.post('/pertes/create').type('form').send({ quantite: 50, categorie: 'Mauvaise soudure', ...champs }));
}

async function annuler(agent, id, motif = 'erreur de saisie') {
  return pageApres(agent, await agent.post(`/pertes/annuler/${id}`).type('form').send({ motif }));
}

const physique = async () => (await stockEau.calculerStocks()).physique;

describe('saisie', () => {
  test('perte enregistrée : le stock physique baisse, motif et auteur gardés', async () => {
    const page = await declarer(gestionnaire.agent, { detail: 'lot du matin' });
    expect(page.text).toContain('Perte de 50 sachet(s) enregistrée');
    expect(await physique()).toBe(950);
    const m = await MouvementStock.findOne();
    expect(m).toMatchObject({ type: 'perte', quantite: -50, motif: 'Mauvaise soudure — lot du matin', id_user: gestionnaire.user.id, source: 'web' });
  });

  test.each([
    ['motif manquant', { categorie: '' }],
    ['motif inconnu', { categorie: 'Vol' }],
    ['« Autre » sans précision', { categorie: 'Autre', detail: '' }],
    ['quantité 0', { quantite: 0 }],
    ['quantité négative', { quantite: -5 }],
    ['quantité décimale', { quantite: 2.5 }],
    ['quantité vide', { quantite: '' }],
    ['plus que le stock physique', { quantite: 1001 }],
  ])('refusée : %s', async (_libelle, champs) => {
    await declarer(gestionnaire.agent, champs);
    expect(await MouvementStock.count()).toBe(0);
    expect(await physique()).toBe(1000);
  });

  test('« Autre » avec précision : acceptée', async () => {
    await declarer(gestionnaire.agent, { categorie: 'Autre', detail: 'sachets mouillés par la pluie' });
    expect((await MouvementStock.findOne()).motif).toBe('Autre — sachets mouillés par la pluie');
  });

  test('tout le stock peut être déclaré perdu, pas un de plus', async () => {
    await declarer(gestionnaire.agent, { quantite: 1000 });
    expect(await physique()).toBe(0);
  });

  test('formulaire envoyé deux fois (même uuid) : comptée une seule fois', async () => {
    const uuid = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    await declarer(gestionnaire.agent, { uuid });
    const page = await declarer(gestionnaire.agent, { uuid });
    expect(page.text).toContain('déjà enregistrée');
    expect(await MouvementStock.count()).toBe(1);
    expect(await physique()).toBe(950);
  });

  test('la perte apparaît dans le détail du stock physique (page Production)', async () => {
    STOCK.bonsActifs = true;
    await declarer(gestionnaire.agent, { quantite: 30 });
    expect((await stockEau.detailStocks()).mouvements.perte).toBe(-30);
  });
});

describe('historique', () => {
  test('total et total par motif de la période', async () => {
    await declarer(gestionnaire.agent, { quantite: 50, categorie: 'Mauvaise soudure' });
    await declarer(gestionnaire.agent, { quantite: 20, categorie: 'Mauvaise soudure' });
    await declarer(gestionnaire.agent, { quantite: 30, categorie: 'Sachets percés / éclatés' });
    const html = (await gestionnaire.agent.get('/pertes/index')).text;
    expect(html).toMatch(/id="totalPertes">100</);
    expect(html).toMatch(/Mauvaise soudure<\/td><td class="text-end">70</);
    expect(html).toMatch(/Sachets percés \/ éclatés<\/td><td class="text-end">30</);
  });

  test('filtre par période', async () => {
    await declarer(gestionnaire.agent, { quantite: 50 });
    // Perte d'il y a 40 jours
    const ancienne = new Date(`${ajouterJours(aujourdhui(), -40)}T10:00:00`);
    await MouvementStock.create({ uuid: '11111111-2222-4333-8444-555555555555', type: 'perte', quantite: -70, motif: 'Mauvaise soudure', id_user: gestionnaire.user.id, source: 'web', date_operation: ancienne });

    let html = (await gestionnaire.agent.get('/pertes/index').query({ debut: ajouterJours(aujourdhui(), -5), fin: aujourdhui() })).text;
    expect(html).toMatch(/id="totalPertes">50</);
    html = (await gestionnaire.agent.get('/pertes/index').query({ debut: ajouterJours(aujourdhui(), -45), fin: aujourdhui() })).text;
    expect(html).toMatch(/id="totalPertes">120</);
  });
});

describe('annulation par l\'admin', () => {
  test('l\'admin annule : stock rétabli, perte gardée et marquée « Annulée », hors du total', async () => {
    const admin = await connecterWeb('admin');
    await declarer(gestionnaire.agent, { quantite: 500 });
    const perte = await MouvementStock.findOne();
    const page = await annuler(admin.agent, perte.id, 'tapé 500 au lieu de 50');
    expect(page.text).toContain('annulée');
    expect(await physique()).toBe(1000);

    const annulation = await MouvementStock.findOne({ where: { id_mouvement_annule: perte.id } });
    expect(annulation).toMatchObject({ type: 'perte', quantite: 500, id_user: admin.user.id });
    expect(annulation.motif).toContain('tapé 500 au lieu de 50');
    expect(await MouvementStock.count()).toBe(2);

    const html = (await admin.agent.get('/pertes/index')).text;
    expect(html).toContain('Annulée');
    expect(html).toMatch(/id="totalPertes">0</);
    expect((await stockEau.detailStocks()).mouvements.perte).toBe(0);
  });

  test('deux fois la même perte : refusé', async () => {
    const admin = await connecterWeb('admin');
    await declarer(gestionnaire.agent, { quantite: 50 });
    const perte = await MouvementStock.findOne();
    await annuler(admin.agent, perte.id);
    const page = await annuler(admin.agent, perte.id);
    expect(page.text).toContain('déjà été annulée');
    expect(await physique()).toBe(1000);
  });

  test('sans motif : refusé', async () => {
    const admin = await connecterWeb('admin');
    await declarer(gestionnaire.agent, { quantite: 50 });
    const perte = await MouvementStock.findOne();
    await annuler(admin.agent, perte.id, '');
    expect(await physique()).toBe(950);
  });

  test('on ne peut pas annuler une annulation, ni un autre mouvement', async () => {
    const admin = await connecterWeb('admin');
    await declarer(gestionnaire.agent, { quantite: 50 });
    const perte = await MouvementStock.findOne();
    await annuler(admin.agent, perte.id);
    const annulation = await MouvementStock.findOne({ where: { id_mouvement_annule: perte.id } });
    await annuler(admin.agent, annulation.id);
    const bon = await stockEau.creerBon({ origine_type: 'vente', quantite: 10, id_user: admin.user.id });
    const { mouvement } = await stockEau.enlever({ id_bon: bon.id, quantite: 10, id_user: admin.user.id });
    await annuler(admin.agent, mouvement.id);
    expect(await MouvementStock.count()).toBe(3);
  });

  test('le gestionnaire ne peut pas annuler', async () => {
    await declarer(gestionnaire.agent, { quantite: 50 });
    const perte = await MouvementStock.findOne();
    const res = await gestionnaire.agent.post(`/pertes/annuler/${perte.id}`).type('form').send({ motif: 'test' });
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await physique()).toBe(950);
    expect((await gestionnaire.agent.get('/pertes/index')).text).not.toContain('/pertes/annuler/');
  });
});

describe('droits et accès', () => {
  test.each(['admin', 'gestionnaire', 'usine'])('%s ouvre la page', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/pertes/index')).status).toBe(200);
  });

  test.each(['magasinier', 'caissier', 'visualisation'])('%s est refusé (page et saisie)', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/pertes/index')).status).toBe(302);
    await u.agent.post('/pertes/create').type('form').send({ quantite: 10, categorie: 'Mauvaise soudure' });
    expect(await MouvementStock.count()).toBe(0);
  });

  test('lien du menu seulement quand le stock réel est activé', async () => {
    STOCK.bonsActifs = false;
    expect((await gestionnaire.agent.get('/')).text).not.toContain('href="/pertes/index"');
    STOCK.bonsActifs = true;
    expect((await gestionnaire.agent.get('/')).text).toContain('href="/pertes/index"');
  });
});
