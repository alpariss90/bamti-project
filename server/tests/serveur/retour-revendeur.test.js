// Étape 1 bis, fonctionnalité 7 : retour du soir du revendeur (web, /journees-revendeur/retour/:id) —
// bouton seulement pour une journée clôturée (usine seule), écran à l'aveugle, dette, manque de bonus,
// anomalie, stock remis, bon clôturé, retour d'un jour précédent (bandeau), pastille, avant la bascule.
const { viderBase, connecterWeb, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');
const { calculerCompteurs } = require('../../utils/menu');

const { JourneeRevendeur, ChargementRevendeur, RetourRevendeur, BonEnlevement, VenteTmp, ClientTmp, StockSachetEntree } = db;

let admin;
let gestionnaire;
let usine;
let revendeur;
let clientTel;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  // Client saisi sur le téléphone : numéro au-delà de 10 000 (en dessous, c'est un client du web)
  clientTel = await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const physique = async () => (await stockEau.calculerStocks()).physique;

// Journée chargée (1 000 + 40 de bonus), ventes du téléphone, puis clôture (rien encaissé : pas de remise)
async function journeeCloturee({ vendu = 500 } = {}) {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
  await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: chargement.id, id_user: usine.user.id });
  if (vendu) {
    await VenteTmp.create({ type_vente: 'livrer', quantite: vendu, type_paiement: 'echellonner', montant: vendu * 350, prix_unitaire: 350, date_vente: aujourdhui(), id_client: clientTel.id, user: revendeur.id });
  }
  await jr.cloturer({ id_revendeur: revendeur.id, id_user: revendeur.id });
  return { journee: await JourneeRevendeur.findOne(), chargement: await chargement.reload() };
}

const retour = async (agent, journee, champs) =>
  pageApres(agent, await agent.post(`/journees-revendeur/retour/${journee.id}`).type('form').send(champs));

describe('accès au retour', () => {
  test('bouton « Retour » seulement pour une journée clôturée, pour l\'usine seule', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    expect((await usine.agent.get('/journees-revendeur/index')).text).not.toContain('data-test="retour"');
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
    await jr.charger({ id_chargement: chargement.id, id_user: usine.user.id });
    await jr.cloturer({ id_revendeur: revendeur.id, id_user: revendeur.id });

    expect((await usine.agent.get('/journees-revendeur/index')).text).toContain('data-test="retour"');
    expect((await gestionnaire.agent.get('/journees-revendeur/index')).text).not.toContain('data-test="retour"');
    expect((await (await connecterWeb('magasinier')).agent.get('/journees-revendeur/index')).status).toBe(302);
    expect((await admin.agent.get('/journees-revendeur/index')).text).not.toContain('data-test="retour"');
  });

  test('le gestionnaire ne fait pas le retour (usine seule)', async () => {
    const { journee } = await journeeCloturee();
    const res = await gestionnaire.agent.post(`/journees-revendeur/retour/${journee.id}`).type('form').send({ ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await RetourRevendeur.count()).toBe(0);
  });

  test('l\'admin ne fait pas le retour', async () => {
    const { journee } = await journeeCloturee();
    expect((await admin.agent.get(`/journees-revendeur/retour/${journee.id}`)).headers.location).toBe('/dashboard/index');
    const res = await admin.agent.post(`/journees-revendeur/retour/${journee.id}`).type('form').send({ ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await RetourRevendeur.count()).toBe(0);
  });

  test('journée pas encore clôturée : retour impossible', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
    const journee = await JourneeRevendeur.findOne();
    const page = await pageApres(usine.agent, await usine.agent.get(`/journees-revendeur/retour/${journee.id}`));
    expect(page.text).toContain('pas encore clôturé');
  });

  test('écran : chargé, vendu, doit ramener ; champs vides (comptage à l\'aveugle)', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const html = (await usine.agent.get(`/journees-revendeur/retour/${journee.id}`)).text;
    expect(html).toContain('Ali Moussa');
    expect(html).toMatch(/id="doitRamener">500</);
    expect(html).toMatch(/id="ramene" name="ramene" min="0"/);
    expect(html).not.toMatch(/name="ramene"[^>]*value=/);
  });
});

describe('enregistrement du retour', () => {
  test('tout est juste : stock remis, bon clôturé, journée « Retour fait », pas de dette', async () => {
    const { journee, chargement } = await journeeCloturee({ vendu: 500 });
    const res = await retour(usine.agent, journee, { ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(res.text).toContain('Retour enregistré');
    expect((await journee.reload()).statut).toBe('controlee');
    expect(await RetourRevendeur.findOne()).toMatchObject({ ramene: 500, bonus_ramene: 20, dette: 0, anomalie: false, id_user: usine.user.id });
    expect((await BonEnlevement.findByPk(chargement.id_bon)).statut).toBe('cloture');
    expect(await physique()).toBe(5000 - 1040 + 520);
    const html = (await usine.agent.get('/journees-revendeur/index')).text;
    expect(html).toContain('Retour fait');
    expect(html).toMatch(/Ramené 500 \+ 20/);
    expect(html).not.toContain('data-test="retour"');
  });

  test('manque de sachets : dette affichée', async () => {
    const { journee } = await journeeCloturee({ vendu: 400 });
    const res = await retour(usine.agent, journee, { ramene: 500, bonus_ramene: 24, bonus: 'correct' });
    expect(res.text).toContain('Dette du revendeur : 100');
    expect((await RetourRevendeur.findOne()).dette).toBe(100);
    expect((await gestionnaire.agent.get('/journees-revendeur/index')).text).toContain('data-test="dette"'); // le gestionnaire suit
  });

  test('manque sur le bonus (saisi à la main) : ajouté à la dette', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    await retour(usine.agent, journee, { ramene: 500, bonus_ramene: 10, bonus: 'manque', manque_bonus: 10 });
    expect(await RetourRevendeur.findOne()).toMatchObject({ manque_bonus: 10, dette: 10, bonus_correct: false });
  });

  test('« Il manque » sans quantité : refusé, on reste sur l\'écran du retour', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const res = await usine.agent.post(`/journees-revendeur/retour/${journee.id}`).type('form').send({ ramene: 500, bonus_ramene: 10, bonus: 'manque' });
    expect(res.headers.location).toBe(`/journees-revendeur/retour/${journee.id}`);
    expect(await RetourRevendeur.count()).toBe(0);
  });

  test('surplus : anomalie à vérifier, pas de crédit', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const res = await retour(usine.agent, journee, { ramene: 530, bonus_ramene: 20, bonus: 'correct' });
    expect(res.text).toContain('Anomalie à vérifier');
    expect(await RetourRevendeur.findOne()).toMatchObject({ surplus: 30, dette: 0, anomalie: true });
    expect((await usine.agent.get('/journees-revendeur/index')).text).toContain('data-test="anomalie"');
  });

  test('retour enregistré deux fois : refusé', async () => {
    const { journee } = await journeeCloturee();
    await retour(usine.agent, journee, { ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    const page = await pageApres(usine.agent, await usine.agent.get(`/journees-revendeur/retour/${journee.id}`));
    expect(page.text).toContain('déjà été enregistré');
    await usine.agent.post(`/journees-revendeur/retour/${journee.id}`).type('form').send({ ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(await RetourRevendeur.count()).toBe(1);
  });
});

describe('retour d\'un jour précédent', () => {
  test('bandeau « Retours en attente » sur la page du jour ; le retour d\'hier se fait aujourd\'hui', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    const journee = await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: hier, statut: 'cloturee', cloture_par: 'revendeur', date_cloture: new Date() });
    await ChargementRevendeur.create({ id_journee: journee.id, quantite_demandee: 300, quantite: 300, bonus: 12, statut: 'chargee', id_user_demande: revendeur.id });

    const html = (await usine.agent.get('/journees-revendeur/index')).text;
    expect(html).toContain('id="retoursEnAttente"');
    expect(html).toContain(`/journees-revendeur/retour/${journee.id}`);

    await retour(usine.agent, journee, { ramene: 300, bonus_ramene: 12, bonus: 'correct' });
    expect((await journee.reload()).statut).toBe('controlee');
    expect((await usine.agent.get('/journees-revendeur/index')).text).not.toContain('id="retoursEnAttente"');
  });
});

describe('pastille et bascule', () => {
  test('pastille : un retour à faire compte pour l\'usine, pas pour le gestionnaire ni l\'admin', async () => {
    await journeeCloturee();
    expect((await calculerCompteurs('usine')).revendeursJour).toBe(1);
    expect((await calculerCompteurs('gestionnaire')).revendeursJour).toBe(0);
    expect((await calculerCompteurs('admin')).revendeursJour).toBe(0);
  });

  test('avant la bascule : dette enregistrée, stock inchangé', async () => {
    STOCK.bonsActifs = false;
    const { journee } = await journeeCloturee({ vendu: 400 });
    await retour(usine.agent, journee, { ramene: 500, bonus_ramene: 24, bonus: 'correct' });
    expect((await RetourRevendeur.findOne()).dette).toBe(100);
    expect(await physique()).toBe(5000);
  });
});
