// Sorties chauffeur, fonctionnalité 2 : la page de l'admin (/sorties-chauffeur/index) — autoriser (double envoi
// compté une fois), modifier (même bon), annuler, filtres, droits, lien du menu.
const crypto = require('crypto');
const { viderBase, connecterWeb, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { construireMenu } = require('../../utils/menu');
const STOCK = require('../../config/stock');

const { SortieChauffeur, BonEnlevement } = db;

let admin;

beforeAll(async () => {
  await viderBase();
  ({ agent: admin } = await connecterWeb('admin'));
});
beforeEach(() => { STOCK.bonsActifs = true; });
afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

const autoriser = (agent, donnees = {}) => agent.post('/sorties-chauffeur/create').type('form')
  .send({ quantite: 800, chauffeur: 'Issa', immatriculation: 'AB 1234', jeton: crypto.randomUUID(), ...donnees });

test('autoriser : sortie + bon créés, le message donne le numéro du bon, la page la liste', async () => {
  const page = await pageApres(admin, await autoriser(admin));
  const sortie = await SortieChauffeur.findOne({ order: [['id', 'DESC']] });
  const bon = await BonEnlevement.findByPk(sortie.id_bon);
  expect(page.text).toContain(`Sortie n° ${sortie.id} autorisée : 800 sachets pour Issa (AB 1234)`);
  expect(page.text).toContain(`${bon.code.slice(0, 5)} ${bon.code.slice(5)}`);
  expect(page.text).toContain('Autorisée (à charger)');
  expect(page.text).toMatch(/À charger à l'usine[\s\S]*?1 sortie\(s\) · 800 sachets/);
});

test('formulaire envoyé deux fois (même jeton) : une seule sortie', async () => {
  const avant = await SortieChauffeur.count();
  const jeton = crypto.randomUUID();
  await pageApres(admin, await autoriser(admin, { jeton }));
  const page = await pageApres(admin, await autoriser(admin, { jeton }));
  expect(page.text).toContain('Sortie déjà enregistrée');
  expect(await SortieChauffeur.count()).toBe(avant + 1);
});

test('erreur de saisie : message, rien de créé', async () => {
  const avant = await SortieChauffeur.count();
  const page = await pageApres(admin, await autoriser(admin, { chauffeur: '' }));
  expect(page.text).toContain('Le nom du chauffeur est obligatoire.');
  expect(await SortieChauffeur.count()).toBe(avant);
});

test('modifier puis annuler', async () => {
  await pageApres(admin, await autoriser(admin));
  const sortie = await SortieChauffeur.findOne({ order: [['id', 'DESC']] });
  let page = await pageApres(admin, await admin.post(`/sorties-chauffeur/modifier/${sortie.id}`).type('form')
    .send({ quantite: 600, chauffeur: 'Ali', immatriculation: 'CD 9' }));
  expect(page.text).toContain(`Sortie n° ${sortie.id} modifiée : 600 sachets, Ali (CD 9)`);
  expect((await BonEnlevement.findByPk(sortie.id_bon)).quantite_due).toBe(600);

  page = await pageApres(admin, await admin.post(`/sorties-chauffeur/annuler/${sortie.id}`).type('form').send({ motif: 'pas de véhicule' }));
  expect(page.text).toContain(`Sortie n° ${sortie.id} annulée`);
  expect((await sortie.reload()).statut).toBe('annulee');

  page = await pageApres(admin, await admin.post(`/sorties-chauffeur/annuler/${sortie.id}`).type('form').send({}));
  expect(page.text).toContain('Impossible d’annuler cette sortie : elle est annulée.');
});

test('filtres : un autre jour, un état', async () => {
  let res = await admin.get('/sorties-chauffeur/index?date=2026-01-02');
  expect(res.text).toContain('Sorties du 02/01/2026');
  expect(res.text).toContain('Aucune sortie ce jour-là.');
  res = await admin.get('/sorties-chauffeur/index?statut=repartie');
  expect(res.text).toContain('Aucune sortie dans cet état ce jour-là.');
});

test('avant la bascule : la page le dit, pas de formulaire', async () => {
  STOCK.bonsActifs = false;
  const res = await admin.get('/sorties-chauffeur/index');
  expect(res.text).toContain('pas encore activé');
  expect(res.text).not.toContain('id="formSortie"');
});

test.each(['gestionnaire', 'caissier', 'usine'])('%s : ni la page ni les actions', async (profil) => {
  const { agent } = await connecterWeb(profil);
  expect((await agent.get('/sorties-chauffeur/index')).headers.location).toBe('/');
  const avant = await SortieChauffeur.count();
  await autoriser(agent);
  expect(await SortieChauffeur.count()).toBe(avant);
});

test('menu : lien pour l’admin après la bascule seulement', async () => {
  await creerUtilisateur('admin');
  const menu = (profil) => JSON.stringify(construireMenu({ profil, chemin: '/', compteurs: {} }));
  expect(menu('admin')).toContain('/sorties-chauffeur/index');
  expect(menu('gestionnaire')).not.toContain('/sorties-chauffeur/index');
  STOCK.bonsActifs = false;
  expect(menu('admin')).not.toContain('/sorties-chauffeur/index');
});

// ── F3 : la caisse imprime le bon ─────────────────────────────────────────────────
describe('caisse : bon à imprimer (F3)', () => {
  const sc = require('../../services/sortiesChauffeur');
  const { calculerCompteurs } = require('../../utils/menu');
  let caissiere;
  let sortie;

  beforeAll(async () => {
    ({ agent: caissiere } = await connecterWeb('caissier'));
  });
  beforeEach(async () => {
    const auteur = await creerUtilisateur('admin');
    sortie = await sc.creer({ quantite: 750, chauffeur: 'Moussa', immatriculation: 'NI 4521', id_user: auteur.id });
  });

  test('la caissière voit la sortie autorisée du jour et son bouton d’impression ; pastille du menu', async () => {
    const res = await caissiere.get('/sorties-chauffeur/caisse');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Moussa');
    expect(res.text).toContain(`/sorties-chauffeur/bon/${sortie.id}?imprimer=1`);
    const compteurs = await calculerCompteurs('caissier');
    expect(compteurs.sortiesAImprimer).toBe(await SortieChauffeur.count({ where: { statut: 'autorisee' } }));
  });

  test('le bon : QR, numéro, chauffeur, véhicule, quantité, consigne', async () => {
    const bon = await BonEnlevement.findByPk(sortie.id_bon);
    const res = await caissiere.get(`/sorties-chauffeur/bon/${sortie.id}?imprimer=1`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('BON DE SORTIE CHAUFFEUR');
    expect(res.text).toContain('<svg');
    expect(res.text).toContain(`N° ${bon.code.slice(0, 5)} ${bon.code.slice(5)}`);
    expect(res.text).toContain('Moussa');
    expect(res.text).toContain('NI 4521');
    expect(res.text).toMatch(/Sachets à charger : <strong>750<\/strong>/);
    expect(res.text).toContain('toute la quantité');
    expect(res.text).toContain('href="/sorties-chauffeur/caisse"');
  });

  test('après une modification : même numéro, nouvelle quantité ; après le chargement : ne s’imprime plus', async () => {
    const code = (await BonEnlevement.findByPk(sortie.id_bon)).code;
    await sc.modifier({ id_sortie: sortie.id, quantite: 700, chauffeur: 'Moussa', immatriculation: 'NI 4521' });
    let res = await caissiere.get(`/sorties-chauffeur/bon/${sortie.id}`);
    expect(res.text).toContain(`N° ${code.slice(0, 5)} ${code.slice(5)}`);
    expect(res.text).toMatch(/Sachets à charger : <strong>700<\/strong>/);

    const usine = await creerUtilisateur('usine');
    await sc.charger({ id_sortie: sortie.id, id_user: usine.id });
    res = await caissiere.get(`/sorties-chauffeur/bon/${sortie.id}`);
    expect(res.headers.location).toBe('/sorties-chauffeur/caisse');
    const page = await pageApres(caissiere, res);
    expect(page.text).toContain(`Le bon de la sortie n° ${sortie.id} ne s’imprime plus : chargée (en ville).`);
    expect(page.text).toMatch(/Autres sorties d'aujourd'hui[\s\S]*Moussa/);
  });

  test('la caissière n’a pas la page de l’admin ; le gestionnaire et l’usine n’impriment pas', async () => {
    expect((await caissiere.get('/sorties-chauffeur/index')).headers.location).toBe('/');
    for (const profil of ['gestionnaire', 'usine']) {
      const { agent } = await connecterWeb(profil);
      expect((await agent.get('/sorties-chauffeur/caisse')).headers.location).toBe('/');
      expect((await agent.get(`/sorties-chauffeur/bon/${sortie.id}`)).headers.location).toBe('/');
    }
  });

  test('l’admin imprime depuis sa page ; retour vers sa page', async () => {
    const res = await admin.get('/sorties-chauffeur/index');
    expect(res.text).toContain(`/sorties-chauffeur/bon/${sortie.id}?imprimer=1`);
    const bon = await admin.get(`/sorties-chauffeur/bon/${sortie.id}`);
    expect(bon.text).toContain('href="/sorties-chauffeur/index"');
  });
});

// ── F4 : l'usine charge et enregistre le retour sur le web (écran « Retrait de sachets ») ──
describe('usine : chargement et retour sur le web (F4)', () => {
  const sc = require('../../services/sortiesChauffeur');
  const stockEau = require('../../services/stockEau');
  let usine;
  let sortie;
  let code;

  beforeAll(async () => {
    ({ agent: usine } = await connecterWeb('usine'));
    await db.StockSachetEntree.create({ quantite: 10000, date_production: new Date().toISOString().slice(0, 10), observation: 'production test' });
  });
  beforeEach(async () => {
    const auteur = await creerUtilisateur('admin');
    sortie = await sc.creer({ quantite: 600, chauffeur: "Abdou l'Ancien", immatriculation: 'NI 77', id_user: auteur.id });
    code = (await BonEnlevement.findByPk(sortie.id_bon)).code;
  });

  test('parcours : scan → « Charger tout » → scan au retour → ramenés → consommé, bon clôturé', async () => {
    let page = await usine.get(`/retrait/index?code=${code}`);
    expect(page.text).toContain('id="blocSortie"');
    expect(page.text).toContain('Charger tout (600)');
    expect(page.text).not.toContain('action="/retrait/enlever"');
    expect(page.text).toMatch(/Sorties chauffeur à charger ou en ville[\s\S]*Abdou l&#39;Ancien/);

    const avant = await stockEau.calculerStocks();
    page = await pageApres(usine, await usine.post('/sorties-chauffeur/charger').type('form').send({ code, uuid: crypto.randomUUID() }));
    expect(page.text).toContain(`Sortie n° ${sortie.id} chargée : 600 sachets remis à Abdou l&#39;Ancien (NI 77)`);
    expect(page.text).toContain('id="formRetourSortie"');
    expect(page.text).toContain('En ville (retour à faire)');
    expect(avant.physique - (await stockEau.calculerStocks()).physique).toBe(600);

    page = await pageApres(usine, await usine.post('/sorties-chauffeur/retour').type('form')
      .send({ code, ramene: 150, commentaire: 'rentré à 19 h', uuid: crypto.randomUUID() }));
    expect(page.text).toContain(`Retour de la sortie n° ${sortie.id} enregistré : 150 sachet(s) ramené(s)`);
    expect(page.text).toContain('Consommés en ville : 450');
    expect(page.text).toContain('Retour fait');
    expect(page.text).not.toContain('action="/retrait/retour"');
    await sortie.reload();
    expect(sortie).toMatchObject({ statut: 'rentree', ramene: 150, commentaire_retour: 'rentré à 19 h' });
    expect((await BonEnlevement.findByPk(sortie.id_bon)).statut).toBe('cloture');
  });

  test('refus affichés : plus que le chargé, sortie d’un jour passé, sortie annulée', async () => {
    await pageApres(usine, await usine.post('/sorties-chauffeur/charger').type('form').send({ code }));
    let page = await pageApres(usine, await usine.post('/sorties-chauffeur/retour').type('form').send({ code, ramene: 601 }));
    expect(page.text).toContain('il ne peut pas en ramener 601');

    const auteur = await creerUtilisateur('admin');
    const ancienne = await sc.creer({ quantite: 10, chauffeur: 'Ali', immatriculation: 'X 1', id_user: auteur.id });
    await ancienne.update({ date_sortie: '2026-01-02' });
    const codeAncienne = (await BonEnlevement.findByPk(ancienne.id_bon)).code;
    page = await usine.get(`/retrait/index?code=${codeAncienne}`);
    expect(page.text).toContain('Cette sortie était prévue le 02/01/2026 : elle ne se charge plus.');
    expect(page.text).not.toContain('data-test="charger-sortie"');

    const annulee = await sc.creer({ quantite: 10, chauffeur: 'Ali', immatriculation: 'X 1', id_user: auteur.id });
    await sc.annuler({ id_sortie: annulee.id, id_user: auteur.id });
    page = await usine.get(`/retrait/index?code=${(await BonEnlevement.findByPk(annulee.id_bon)).code}`);
    expect(page.text).toContain("Cette sortie a été annulée par l'admin");
  });

  test('admin, gestionnaire et caissière ne chargent pas et ne font pas le retour', async () => {
    for (const profil of ['admin', 'gestionnaire', 'caissier']) {
      const { agent } = await connecterWeb(profil);
      expect((await agent.post('/sorties-chauffeur/charger').type('form').send({ code })).headers.location).toBe('/');
    }
    expect((await sortie.reload()).statut).toBe('autorisee');
  });
});
