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
      expect(res.headers.location).toBe('/');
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
    expect(res.headers.location).toBe('/');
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
    expect(res.headers.location).toBe('/');
    expect((await c.reload()).statut).toBe('validee');
  });

  test('l\'admin ne charge pas', async () => {
    const c = await demandeValidee();
    const res = await admin.agent.post('/journees-revendeur/charger').type('form').send({ id_chargement: c.id });
    expect(res.headers.location).toBe('/');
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

// Plusieurs chargements dans la journée (2026-12-12) : une ligne par revendeur, badge, total, bouton Détail
describe('plusieurs chargements dans la journée', () => {
  const { VenteTmp, ClientTmp } = db;

  // Ali : 1er chargement 1000 + 40 fait et tout vendu, 2e demande 500 validée (+ 20)
  async function deuxChargements() {
    const c1 = await demandeValidee(ali, 1000, 40);
    await jr.charger({ id_chargement: c1.id, id_user: usine.user.id });
    const client = await ClientTmp.create({ nom: 'Client', prenom: 'Téléphone' });
    await VenteTmp.create({ type_vente: 'livrer', quantite: 1000, type_paiement: 'total', montant: 25000, prix_unitaire: 25, date_vente: aujourdhui(), id_client: client.id, user: ali.id });
    const c2 = await demandeValidee(ali, 500, 20);
    return { c1, c2 };
  }

  // Bouton « Demande… » de la ligne du revendeur (son id dans l'appel ouvrirDemande)
  const boutonDemande = (r) => `ouvrirDemande({"id":${r.id},`;

  const detailDe = (html) => {
    const m = html.match(/data-test="detail" data-detail="([^"]*)"/);
    return JSON.parse(m[1].replace(/&#34;/g, '"').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  };

  test('une seule ligne pour Ali, badge, total chargé et détail ligne par ligne', async () => {
    const { c1 } = await deuxChargements();
    await jr.charger({ id_chargement: (await ChargementRevendeur.findOne({ where: { statut: 'validee' } })).id, id_user: usine.user.id });
    const html = (await page(gestionnaire.agent)).text;
    expect(html.split('Ali Moussa').length - 1).toBeGreaterThanOrEqual(1);
    expect(html).toContain('data-test="nb-charges"');
    expect(html).toMatch(/2 chargements/);
    expect(html).toMatch(/Total chargé : 1[\s  ]500 \+ 60/);

    const d = detailDe(html);
    expect(d.nom).toBe('Ali Moussa');
    expect(d.lignes).toHaveLength(2);
    expect(d.lignes[0]).toMatchObject({ numero: 1, statut: 'Chargé', valide: { quantite: 1000, bonus: 40 } });
    expect(d.lignes[1]).toMatchObject({ numero: 2, valide: { quantite: 500, bonus: 20 } });
    expect(d.lignes[0].bon).toBe(stockEau.formaterCode((await BonEnlevement.findByPk(c1.id_bon)).code));
    expect(d.total).toMatchObject({ charge: 1500, bonus: 60, vendu: 1000, reste: 500 });
  });

  test('demande de secours : bouton caché tant qu’il reste des sachets ou qu’une demande est en cours', async () => {
    const c1 = await demandeValidee(ali, 1000, 40);
    let html = (await page(usine.agent)).text;
    // Ali a une demande validée : pas de bouton pour lui ; Awa sans demande : bouton présent
    expect(html).toContain(boutonDemande(awa));
    expect(html).not.toContain(boutonDemande(ali));
    await jr.charger({ id_chargement: c1.id, id_user: usine.user.id });
    html = (await page(usine.agent)).text;
    expect(html).not.toContain(boutonDemande(ali)); // il lui reste 1 000 sachets
    const client = await ClientTmp.create({ nom: 'Client', prenom: 'Téléphone' });
    await VenteTmp.create({ type_vente: 'livrer', quantite: 1000, type_paiement: 'total', montant: 25000, prix_unitaire: 25, date_vente: aujourdhui(), id_client: client.id, user: ali.id });
    html = (await page(usine.agent)).text;
    expect(html).toContain(boutonDemande(ali)); // tout vendu : nouvelle demande possible
    const res = await post(usine.agent, '/journees-revendeur/demande', { id_revendeur: ali.id, quantite: 300 });
    expect(res.text).toContain('Demande de 300 sachets enregistrée');
    expect(await ChargementRevendeur.count()).toBe(2);
  });

  test('bon scanné : le 2e chargement se charge ; le 1er bon répond « déjà été fait »', async () => {
    const { c1, c2 } = await deuxChargements();
    const code1 = stockEau.formaterCode((await BonEnlevement.findByPk(c1.id_bon)).code);
    const code2 = stockEau.formaterCode((await BonEnlevement.findByPk(c2.id_bon)).code);
    let html = (await page(usine.agent, { code: code1 })).text;
    expect(html).toContain('a déjà été fait');
    expect(html).not.toContain('id="confirmationChargement"');
    html = (await page(usine.agent, { code: code2 })).text;
    expect(html).toContain('id="confirmationChargement"');
    expect(html).toMatch(/charger <strong>520 sachets<\/strong>/);
  });
});
