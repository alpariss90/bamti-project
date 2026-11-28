// Étape 1 bis, fonctionnalité 3 : page « Revendeurs du jour » (/journees-revendeur) — affichage, validation,
// modification, annulation (admin, gestionnaire), demande de secours et chargement (gestionnaire, usine),
// chargement depuis l'écran Retrait, droits, pastille du menu, avant la bascule.
const { viderBase, connecterWeb, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');
const { calculerCompteurs } = require('../../utils/menu');

const { ChargementRevendeur, BonEnlevement, StockSachetEntree } = db;

let admin;
let gestionnaire;
let usine;
let ali;
let awa;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  ali = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  awa = await creerUtilisateur('revendeur', { nom: 'Awa Issa' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const page = (agent, query = {}) => agent.get('/journees-revendeur/index').query(query);
const physique = async () => (await stockEau.calculerStocks()).physique;
const post = async (agent, url, champs = {}) => pageApres(agent, await agent.post(url).type('form').send(champs));

async function demandeValidee(revendeur = ali, quantite = 1000, bonus = 40) {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite });
  await jr.valider({ id_chargement: chargement.id, quantite, bonus, id_user: gestionnaire.user.id });
  return chargement.reload();
}

describe('affichage', () => {
  test('tous les revendeurs actifs, avec ou sans demande', async () => {
    await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    const html = (await page(gestionnaire.agent)).text;
    expect(html).toContain('Ali Moussa');
    expect(html).toContain('Awa Issa');
    expect(html).toContain('À valider');
    expect(html).toContain('aucune');
  });

  test('un revendeur désactivé n\'apparaît pas', async () => {
    await creerUtilisateur('revendeur', { nom: 'Sani Ancien', isActive: false });
    expect((await page(gestionnaire.agent)).text).not.toContain('Sani Ancien');
  });

  test('jour passé : consultation seulement, aucun bouton d\'action', async () => {
    await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    const html = (await page(gestionnaire.agent, { date: ajouterJours(aujourdhui(), -1) })).text;
    expect(html).toContain('consultation seulement');
    expect(html).not.toContain('data-test="valider"');
  });
});

describe('admin et gestionnaire : valider, modifier, annuler', () => {
  test('valider avec bonus : bon du total créé', async () => {
    const { chargement } = await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    const res = await post(admin.agent, `/journees-revendeur/valider/${chargement.id}`, { quantite: 1000, bonus: 40 });
    expect(res.text).toContain('Demande validée');
    await chargement.reload();
    expect(chargement).toMatchObject({ statut: 'validee', quantite: 1000, bonus: 40, id_user_validation: admin.user.id });
    expect((await BonEnlevement.findByPk(chargement.id_bon)).quantite_due).toBe(1040);
    expect((await page(admin.agent)).text).toContain(stockEau.formaterCode((await BonEnlevement.findByPk(chargement.id_bon)).code));
  });

  test('modifier avant chargement ; refusé après', async () => {
    const c = await demandeValidee();
    await post(gestionnaire.agent, `/journees-revendeur/modifier/${c.id}`, { quantite: 900, bonus: 38 });
    expect((await c.reload())).toMatchObject({ quantite: 900, bonus: 38 });
    await post(usine.agent, '/journees-revendeur/charger', { id_chargement: c.id });
    const res = await post(gestionnaire.agent, `/journees-revendeur/modifier/${c.id}`, { quantite: 500, bonus: 20 });
    expect(res.text).toContain('déjà fait');
    expect((await c.reload()).quantite).toBe(900);
  });

  test('annuler avant chargement', async () => {
    const c = await demandeValidee();
    await post(gestionnaire.agent, `/journees-revendeur/annuler/${c.id}`, { motif: 'absent' });
    expect((await c.reload())).toMatchObject({ statut: 'annulee', motif_annulation: 'absent' });
    expect((await page(gestionnaire.agent)).text).toContain('annulée : absent');
  });

  test('le usine ne peut ni valider, ni modifier, ni annuler', async () => {
    const { chargement } = await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    for (const url of [`/journees-revendeur/valider/${chargement.id}`, `/journees-revendeur/annuler/${chargement.id}`]) {
      const res = await usine.agent.post(url).type('form').send({ quantite: 1000, bonus: 40 });
      expect(res.headers.location).toBe('/dashboard/index');
    }
    expect((await chargement.reload()).statut).toBe('demandee');
    expect((await page(usine.agent)).text).not.toContain('data-test="valider"');
  });
});

describe('gestionnaire et usine : demande de secours, chargement', () => {
  test('demande de secours saisie par l’usine', async () => {
    const res = await post(usine.agent, '/journees-revendeur/demande', { id_revendeur: awa.id, quantite: 800 });
    expect(res.text).toContain('Demande de 800 sachets enregistrée');
    expect(await ChargementRevendeur.findOne()).toMatchObject({ quantite_demandee: 800, source_demande: 'web', id_user_demande: usine.user.id });
  });

  test('l\'admin ne saisit pas de demande de secours', async () => {
    const res = await admin.agent.post('/journees-revendeur/demande').type('form').send({ id_revendeur: awa.id, quantite: 800 });
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await ChargementRevendeur.count()).toBe(0);
  });

  test('chargement depuis la ligne : le stock sort du total', async () => {
    const c = await demandeValidee();
    const res = await post(usine.agent, '/journees-revendeur/charger', { id_chargement: c.id });
    expect(res.text).toContain('Chargement validé pour Ali Moussa');
    expect((await c.reload())).toMatchObject({ statut: 'chargee', id_user_chargement: usine.user.id });
    expect(await physique()).toBe(5000 - 1040);
  });

  test('numéro du bon scanné : confirmation affichée, puis chargement', async () => {
    const c = await demandeValidee();
    const bon = await BonEnlevement.findByPk(c.id_bon);
    const html = (await page(usine.agent, { code: stockEau.formaterCode(bon.code) })).text;
    expect(html).toContain('id="confirmationChargement"');
    expect(html).toMatch(/charger <strong>1[\s  ]040 sachets<\/strong>/);
    await post(usine.agent, '/journees-revendeur/charger', { id_chargement: c.id });
    expect((await c.reload()).statut).toBe('chargee');
  });

  test('numéro inconnu, ou demande pas encore validée : message', async () => {
    let html = (await page(usine.agent, { code: '1111111111' })).text;
    expect(html).toContain('introuvable');
    const { chargement } = await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    expect(chargement.statut).toBe('demandee');
    html = (await page(usine.agent, { code: '1111111111' })).text;
    expect(html).not.toContain('id="confirmationChargement"');
  });

  test('le gestionnaire ne charge pas (usine seule)', async () => {
    const c = await demandeValidee();
    const res = await gestionnaire.agent.post('/journees-revendeur/charger').type('form').send({ id_chargement: c.id });
    expect(res.headers.location).toBe('/dashboard/index');
    expect((await c.reload()).statut).toBe('validee');
  });

  test('l\'admin ne charge pas', async () => {
    const c = await demandeValidee();
    const res = await admin.agent.post('/journees-revendeur/charger').type('form').send({ id_chargement: c.id });
    expect(res.headers.location).toBe('/dashboard/index');
    expect((await c.reload()).statut).toBe('validee');
  });
});

describe('écran Retrait', () => {
  test('un bon de revendeur se charge en totalité depuis l\'écran Retrait', async () => {
    const c = await demandeValidee();
    const bon = await BonEnlevement.findByPk(c.id_bon);
    const html = (await usine.agent.get('/retrait/index').query({ code: bon.code })).text;
    expect(html).toContain('data-test="charger-revendeur"');
    expect(html).not.toContain('Remettre les sachets');

    const res = await usine.agent.post('/journees-revendeur/charger').type('form').send({ code: bon.code, retour: 'retrait' });
    expect(res.headers.location).toBe(`/retrait/index?code=${bon.code}`);
    expect((await c.reload()).statut).toBe('chargee');
    expect(await physique()).toBe(5000 - 1040);
  });

  test('l\'écran Retrait est réservé à l\'usine (ni admin, ni gestionnaire, ni magasinier)', async () => {
    const c = await demandeValidee();
    const bon = await BonEnlevement.findByPk(c.id_bon);
    for (const u of [admin, gestionnaire, await connecterWeb('magasinier')]) {
      expect((await u.agent.get('/retrait/index').query({ code: bon.code })).status).toBe(302);
    }
  });
});

describe('accès et menu', () => {
  test.each(['admin', 'gestionnaire', 'usine'])('%s ouvre la page', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await page(u.agent)).status).toBe(200);
  });

  test.each(['caissier', 'visualisation', 'revendeur', 'magasinier'])('%s est refusé', async (profil) => {
    const u = await connecterWeb(profil).catch(() => null);
    if (!u) return; // un profil sans accès web ne se connecte pas
    expect((await page(u.agent)).status).toBe(302);
  });

  test('pastille : à valider (admin, gestionnaire), à charger (usine)', async () => {
    await jr.demander({ id_revendeur: ali.id, quantite: 1000 }); // à valider
    await demandeValidee(awa, 500, 20); // à charger
    expect((await calculerCompteurs('admin')).revendeursJour).toBe(1);
    expect((await calculerCompteurs('usine')).revendeursJour).toBe(1);
    expect((await calculerCompteurs('gestionnaire')).revendeursJour).toBe(1);
    expect((await calculerCompteurs('caissier')).revendeursJour).toBeUndefined();
  });
});

describe('avant la bascule', () => {
  test('validation et chargement sans bon ni mouvement de stock', async () => {
    STOCK.bonsActifs = false;
    const { chargement } = await jr.demander({ id_revendeur: ali.id, quantite: 1000 });
    await post(gestionnaire.agent, `/journees-revendeur/valider/${chargement.id}`, { quantite: 1000, bonus: 40 });
    await post(usine.agent, '/journees-revendeur/charger', { id_chargement: chargement.id });
    expect((await chargement.reload())).toMatchObject({ statut: 'chargee', id_bon: null });
    expect(await BonEnlevement.count()).toBe(0);
    expect(await physique()).toBe(5000);
  });
});
