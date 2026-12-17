// Stock réel : inventaire (/inventaires) — comptage à l'aveugle, confirmation, validation (ajustement),
// recompter, double clic, stock qui change pendant la confirmation, rappel hebdomadaire, droits.
const { viderBase, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Inventaire, MouvementStock, StockSachetEntree } = db;

let gestionnaire;

beforeEach(async () => {
  await viderBase();
  gestionnaire = await connecterWeb('gestionnaire');
  await StockSachetEntree.create({ quantite: 1000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const physique = async () => (await stockEau.calculerStocks()).physique;

function verifier(agent, stock_compte, observation = '') {
  return agent.post('/inventaires/verifier').type('form').send({ stock_compte, observation });
}

// Champs cachés du formulaire de confirmation
function champsConfirmation(html) {
  const lire = nom => (html.match(new RegExp(`name="${nom}" value="([^"]*)"`)) || [])[1];
  return { stock_compte: lire('stock_compte'), stock_calcule: lire('stock_calcule'), observation: lire('observation'), uuid: lire('uuid') };
}

async function valider(agent, champs) {
  return pageApres(agent, await agent.post('/inventaires/valider').type('form').send(champs));
}

describe('comptage et confirmation', () => {
  test('le stock calculé n\'est pas affiché avant le comptage', async () => {
    const html = (await gestionnaire.agent.get('/inventaires/index')).text;
    expect(html).toContain('Sachets comptés');
    expect(html).not.toContain('Le logiciel calcule');
  });

  test('confirmation : compté, calculé et écart ; rien n\'est encore enregistré', async () => {
    const res = await verifier(gestionnaire.agent, 950, 'magasin');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Le logiciel calcule');
    expect(res.text).toMatch(/id="ecart">-50</);
    expect(res.text).toContain('Il manque 50 sachet(s)');
    expect(res.text).toContain('href="/inventaires/index"'); // « Recompter »
    expect(await Inventaire.count()).toBe(0);
    expect(await MouvementStock.count()).toBe(0);
  });

  test.each([['vide', ''], ['négatif', '-1'], ['décimal', '12.5'], ['texte', 'abc']])('comptage %s : refusé', async (_l, valeur) => {
    const res = await verifier(gestionnaire.agent, valeur);
    expect(res.status).toBe(302);
    await valider(gestionnaire.agent, { stock_compte: valeur, stock_calcule: 1000, uuid: '' });
    expect(await Inventaire.count()).toBe(0);
  });
});

describe('validation', () => {
  test('manque : ajustement négatif, le stock physique devient le comptage', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 950, 'magasin + camion')).text);
    const page = await valider(gestionnaire.agent, champs);
    expect(page.text).toContain('manque de 50 sachet(s)');
    expect(await physique()).toBe(950);
    const inv = await Inventaire.findOne();
    expect(inv).toMatchObject({ stock_compte: 950, stock_calcule: 1000, ecart: -50, observation: 'magasin + camion', id_user: gestionnaire.user.id });
    const ajustement = await MouvementStock.findOne();
    expect(ajustement).toMatchObject({ type: 'ajustement', quantite: -50, id_inventaire: inv.id });
  });

  test('surplus : ajustement positif', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 1030)).text);
    await valider(gestionnaire.agent, champs);
    expect(await physique()).toBe(1030);
    expect((await MouvementStock.findOne()).quantite).toBe(30);
  });

  test('aucun écart : inventaire enregistré, pas d\'ajustement', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 1000)).text);
    const page = await valider(gestionnaire.agent, champs);
    expect(page.text).toContain('aucun écart');
    expect(await Inventaire.count()).toBe(1);
    expect(await MouvementStock.count()).toBe(0);
  });

  test('comptage de 0 accepté', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 0)).text);
    await valider(gestionnaire.agent, champs);
    expect(await physique()).toBe(0);
  });

  test('« Valider » cliqué deux fois : un seul inventaire', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 950)).text);
    await valider(gestionnaire.agent, champs);
    const page = await valider(gestionnaire.agent, champs);
    expect(page.text).toContain('déjà enregistré');
    expect(await Inventaire.count()).toBe(1);
    expect(await physique()).toBe(950);
  });

  test('stock changé pendant la confirmation : rien n\'est enregistré, nouvel écart affiché', async () => {
    const champs = champsConfirmation((await verifier(gestionnaire.agent, 950)).text);
    // Production de 100 sachets entre la confirmation et la validation
    await StockSachetEntree.create({ quantite: 100, date_production: aujourdhui(), observation: 'pendant le comptage' });
    const res = await gestionnaire.agent.post('/inventaires/valider').type('form').send(champs);
    expect(res.status).toBe(200);
    expect(res.text).toContain('id="avertissementChange"');
    expect(res.text).toMatch(/id="ecart">-150</);
    expect(await Inventaire.count()).toBe(0);

    // On valide la nouvelle confirmation : le stock devient bien le comptage
    await valider(gestionnaire.agent, champsConfirmation(res.text));
    expect(await physique()).toBe(950);
  });

  test('erreur corrigée en refaisant un inventaire : les deux restent dans l\'historique', async () => {
    await valider(gestionnaire.agent, champsConfirmation((await verifier(gestionnaire.agent, 500)).text));
    await valider(gestionnaire.agent, champsConfirmation((await verifier(gestionnaire.agent, 980)).text));
    expect(await physique()).toBe(980);
    expect(await Inventaire.count()).toBe(2);
    const html = (await gestionnaire.agent.get('/inventaires/index')).text;
    expect(html).toMatch(/id="totalEcarts">-20</); // −500 puis +480
  });

  test('l\'inventaire apparaît dans le détail du stock physique', async () => {
    await valider(gestionnaire.agent, champsConfirmation((await verifier(gestionnaire.agent, 990)).text));
    expect((await stockEau.detailStocks()).mouvements.ajustement).toBe(-10);
  });
});

describe('rappel hebdomadaire', () => {
  test('aucun inventaire : rappel affiché', async () => {
    const html = (await gestionnaire.agent.get('/inventaires/index')).text;
    expect(html).toContain('id="alerteRappel"');
    expect(html).toContain('jamais');
  });

  test('inventaire du jour : pas de rappel', async () => {
    await valider(gestionnaire.agent, champsConfirmation((await verifier(gestionnaire.agent, 1000)).text));
    const html = (await gestionnaire.agent.get('/inventaires/index')).text;
    expect(html).not.toContain('id="alerteRappel"');
    expect(html).toContain('aujourd&#39;hui');
  });

  test('dernier inventaire il y a 10 jours : rappel', async () => {
    await Inventaire.create({ date_inventaire: ajouterJours(aujourdhui(), -10), stock_compte: 1000, stock_calcule: 1000, ecart: 0, id_user: gestionnaire.user.id });
    const html = (await gestionnaire.agent.get('/inventaires/index')).text;
    expect(html).toContain('id="alerteRappel"');
    expect(html).toContain('il y a 10 jour(s)');
  });
});

describe('droits et accès', () => {
  test.each(['admin', 'gestionnaire', 'usine'])('%s ouvre la page', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/inventaires/index')).status).toBe(200);
  });

  test.each(['magasinier', 'caissier', 'visualisation'])('%s est refusé (page et validation)', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/inventaires/index')).status).toBe(302);
    await u.agent.post('/inventaires/valider').type('form').send({ stock_compte: 10, stock_calcule: 1000, uuid: '' });
    expect(await Inventaire.count()).toBe(0);
  });

  test('lien du menu seulement quand le stock réel est activé', async () => {
    STOCK.bonsActifs = false;
    expect((await gestionnaire.agent.get('/')).text).not.toContain('href="/inventaires/index"');
    STOCK.bonsActifs = true;
    expect((await gestionnaire.agent.get('/')).text).toContain('href="/inventaires/index"');
  });
});
