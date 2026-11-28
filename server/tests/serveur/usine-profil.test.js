// Profil « usine » (décision du patron, 2026-11-26) : l'usine gère les sachets d'eau (production, statistiques,
// retrait, bons non soldés, revendeurs du jour, pertes, inventaire) ; le gestionnaire peut saisir en secours
// (production, pertes, inventaire) ; l'admin consulte ; le magasinier ne garde que les matières et le matériel.
const { viderBase, connecterWeb, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const STOCK = require('../../config/stock');
const { construireMenu } = require('../../utils/menu');

const { StockSachetEntree, MouvementStock } = db;

let admin;
let gestionnaire;
let usine;
let magasinier;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  magasinier = await connecterWeb('magasinier');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const groupes = profil => Object.fromEntries(
  construireMenu({ profil, chemin: '/', ctx: { mois: 11, annee: 2026 } }).filter(i => i.groupe).map(i => [i.groupe, i.liens.map(l => l.lien)])
);
const produire = (u, quantite = 100) => u.agent.post('/stock-sachet/create').type('form').send({ quantite, date_production: aujourdhui(), observation: 'test' });
const perte = (u) => u.agent.post('/pertes/create').type('form').send({ quantite: 10, categorie: 'Mauvaise soudure' });

describe('menus', () => {
  test('usine : Revendeurs du jour et tout le groupe Sachets ; rien d\'autre', () => {
    const g = groupes('usine');
    expect(Object.keys(g).sort()).toEqual(['Revendeurs', 'Sachets']);
    expect(g.Revendeurs).toEqual(['Revendeurs du jour']);
    // « Tournées » (Étape 3 F7) : visible par l'usine après la bascule (droit tournees.suivi)
    expect(g.Sachets).toEqual(['Production', 'Statistiques', 'Retrait de sachets', 'Bons non soldés', 'Pertes et casse', 'Inventaire', 'Tournées']);
  });

  test('magasinier : seulement Matières et Matériel', () => {
    expect(Object.keys(groupes('magasinier')).sort()).toEqual(['Matières', 'Matériel']);
  });

  test('admin et gestionnaire : le groupe Sachets sans « Retrait de sachets »', () => {
    expect(groupes('admin').Sachets).not.toContain('Retrait de sachets');
    expect(groupes('gestionnaire').Sachets).not.toContain('Retrait de sachets');
    expect(groupes('admin').Sachets).toContain('Pertes et casse');
  });
});

describe('production', () => {
  test('l\'usine enregistre une production', async () => {
    await produire(usine, 300);
    expect(await StockSachetEntree.sum('quantite')).toBe(5300);
  });

  test('le gestionnaire peut enregistrer en secours', async () => {
    await produire(gestionnaire, 200);
    expect(await StockSachetEntree.sum('quantite')).toBe(5200);
  });

  test('l\'admin consulte seulement (pas de formulaire, saisie refusée)', async () => {
    const page = await admin.agent.get('/stock-sachet/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="consultationSeule"');
    expect(page.text).not.toContain('id="entreeForm"');
    const res = await produire(admin, 300);
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await StockSachetEntree.sum('quantite')).toBe(5000);
  });

  test('l\'usine voit les statistiques', async () => {
    expect((await usine.agent.get('/stock-sachet/statistiques')).status).toBe(200);
  });
});

describe('pertes et inventaire', () => {
  test('l\'usine et le gestionnaire saisissent une perte ; l\'admin consulte seulement', async () => {
    await perte(usine);
    await perte(gestionnaire);
    expect(await MouvementStock.count({ where: { type: 'perte' } })).toBe(2);
    const page = await admin.agent.get('/pertes/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="consultationSeule"');
    expect((await perte(admin)).headers.location).toBe('/dashboard/index');
    expect(await MouvementStock.count({ where: { type: 'perte' } })).toBe(2);
  });

  test('l\'usine et le gestionnaire font l\'inventaire ; l\'admin consulte seulement', async () => {
    for (const u of [usine, gestionnaire]) {
      const res = await u.agent.post('/inventaires/verifier').type('form').send({ stock_compte: 4900 });
      expect(res.status).toBe(200);
      expect(res.text).toContain('Le logiciel calcule');
    }
    const page = await admin.agent.get('/inventaires/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="consultationSeule"');
    expect((await admin.agent.post('/inventaires/verifier').type('form').send({ stock_compte: 4900 })).headers.location).toBe('/dashboard/index');
  });
});

describe('magasinier', () => {
  test('plus aucune page des sachets d\'eau ; il garde les matières et le matériel', async () => {
    for (const url of ['/retrait/index', '/bons/index', '/journees-revendeur/index', '/pertes/index', '/inventaires/index', '/stock-sachet/index']) {
      expect((await magasinier.agent.get(url)).status).toBe(302);
    }
    expect((await magasinier.agent.get('/materiel/index')).status).toBe(200);
    expect((await magasinier.agent.get('/mvt_matieres/index')).status).toBe(200);
  });
});

describe('utilisateurs', () => {
  test('le formulaire des utilisateurs propose le profil « Usine »', async () => {
    expect((await admin.agent.get('/users/index')).text).toContain('<option value="usine">');
  });
});
