// Étape 1 bis, fonctionnalité 8 : clôture de secours (web, /journees-revendeur/secours/:id) — le revendeur n'a
// aucun téléphone. Accès (admin, gestionnaire ; journée ouverte et chargée), motif obligatoire, ventes reçues validées,
// remise à soi-même acceptée tout de suite ou en attente chez l'admin, écart, rien encaissé, journée oubliée, suites.
const { viderBase, connecterWeb, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { JourneeRevendeur, ChargementRevendeur, Vente, VenteTmp, PaiementTmp, ClientTmp, CaisseRemise, CaisseJournee, StockSachetEntree } = db;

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
  // Client saisi sur le téléphone : numéro au-delà de 10 000
  clientTel = await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Journée chargée (1 000 + 40), avec des ventes et des versements déjà reçus du téléphone
async function journeeChargee({ vendu = 100, encaisse = 35000 } = {}) {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
  await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: chargement.id, id_user: usine.user.id });
  if (vendu) {
    const v = await VenteTmp.create({ type_vente: 'livrer', quantite: vendu, type_paiement: 'echellonner', montant: vendu * 350, prix_unitaire: 350, date_vente: aujourdhui(), id_client: clientTel.id, user: revendeur.id });
    if (encaisse) await PaiementTmp.create({ id_vente: v.id, montant: encaisse, date: aujourdhui() });
  }
  return JourneeRevendeur.findOne();
}

const secours = async (agent, journee, champs) =>
  pageApres(agent, await agent.post(`/journees-revendeur/secours/${journee.id}`).type('form').send(champs));

describe('accès', () => {
  test('bouton pour l\'admin et le gestionnaire sur une journée ouverte et chargée ; pas pour l’usine', async () => {
    await journeeChargee();
    expect((await gestionnaire.agent.get('/journees-revendeur/index')).text).toContain('data-test="cloture-secours"');
    expect((await admin.agent.get('/journees-revendeur/index')).text).toContain('data-test="cloture-secours"');
    expect((await usine.agent.get('/journees-revendeur/index')).text).not.toContain('data-test="cloture-secours"');
  });

  test('journée seulement demandée (rien de chargé) : pas de clôture de secours', async () => {
    await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    const journee = await JourneeRevendeur.findOne();
    expect((await gestionnaire.agent.get('/journees-revendeur/index')).text).not.toContain('data-test="cloture-secours"');
    const page = await pageApres(gestionnaire.agent, await gestionnaire.agent.get(`/journees-revendeur/secours/${journee.id}`));
    expect(page.text).toContain('annulez plutôt la demande');
  });

  test.each(['usine', 'caissier'])('%s est refusé', async (profil) => {
    const journee = await journeeChargee();
    const u = profil === 'usine' ? usine : await connecterWeb(profil);
    const res = await u.agent.post(`/journees-revendeur/secours/${journee.id}`).type('form').send({ motif: 'test', id_destinataire: gestionnaire.user.id, montant: 35000 });
    expect(res.headers.location).toBe('/dashboard/index');
    expect((await journee.reload()).statut).toBe('ouverte');
  });

  test('écran : ventes et argent reçus, heure du dernier envoi', async () => {
    const journee = await journeeChargee({ vendu: 100, encaisse: 35000 });
    const html = (await gestionnaire.agent.get(`/journees-revendeur/secours/${journee.id}`)).text;
    expect(html).toContain('Ali Moussa');
    expect(html).toMatch(/id="encaisse">35[\s  ]000 F/);
    expect(html).not.toMatch(/id="dernierEnvoi">aucun envoi/);
  });
});

describe('clôture de secours', () => {
  test('motif obligatoire : refusé, la journée reste ouverte', async () => {
    const journee = await journeeChargee();
    const res = await gestionnaire.agent.post(`/journees-revendeur/secours/${journee.id}`).type('form').send({ motif: '', id_destinataire: gestionnaire.user.id, montant: 35000 });
    expect(res.headers.location).toBe(`/journees-revendeur/secours/${journee.id}`);
    expect((await journee.reload()).statut).toBe('ouverte');
  });

  test('argent remis à soi-même : journée clôturée « par le gestionnaire », ventes validées, remise reçue tout de suite', async () => {
    const journee = await journeeChargee({ vendu: 100, encaisse: 35000 });
    const page = await secours(gestionnaire.agent, journee, { motif: 'téléphone volé', id_destinataire: gestionnaire.user.id, montant: 35000 });
    expect(page.text).toContain('Clôture de secours faite pour Ali Moussa');
    await journee.reload();
    expect(journee).toMatchObject({ statut: 'cloturee', cloture_par: 'gestionnaire', id_user_cloture: gestionnaire.user.id, commentaire_cloture: 'téléphone volé' });
    expect(await Vente.count({ where: { user: revendeur.id } })).toBe(1);
    expect((await CaisseRemise.findOne()).statut).toBe('recue');
    expect(await CaisseJournee.findOne()).toMatchObject({ id_user: revendeur.id, id_detenteur: gestionnaire.user.id, montant_detenu: 35000 });
    const html = (await gestionnaire.agent.get('/journees-revendeur/index')).text;
    expect(html).toContain('data-test="secours"');
    // Le retour du soir est maintenant possible : il est fait par l'usine
    expect((await usine.agent.get('/journees-revendeur/index')).text).toContain('data-test="retour"');
  });

  test('argent remis à l\'admin : remise en attente de sa réception', async () => {
    const journee = await journeeChargee();
    await secours(gestionnaire.agent, journee, { motif: 'téléphone cassé', id_destinataire: admin.user.id, montant: 35000 });
    expect(await CaisseRemise.findOne()).toMatchObject({ statut: 'en_attente', id_destinataire: admin.user.id, id_expediteur: revendeur.id });
  });

  test('montant inférieur sans commentaire : refusé ; supérieur à l\'encaissé connu : refusé', async () => {
    const journee = await journeeChargee({ encaisse: 35000 });
    let page = await secours(gestionnaire.agent, journee, { motif: 'volé', id_destinataire: gestionnaire.user.id, montant: 30000 });
    expect(page.text).toContain('expliquez l’écart');
    page = await secours(gestionnaire.agent, journee, { motif: 'volé', id_destinataire: gestionnaire.user.id, montant: 40000 });
    expect(page.text).toContain('pas remettre plus');
    expect((await journee.reload()).statut).toBe('ouverte');
    expect(await Vente.count()).toBe(0);
  });

  test('rien encaissé : clôture sans remise', async () => {
    const journee = await journeeChargee({ vendu: 100, encaisse: 0 });
    const page = await secours(admin.agent, journee, { motif: 'téléphone volé' });
    expect(page.text).toContain('Rien à remettre');
    expect((await journee.reload()).statut).toBe('cloturee');
    expect(await CaisseRemise.count()).toBe(0);
  });

  test('après la clôture de secours, une vente arrivant pour ce jour est refusée', async () => {
    const journee = await journeeChargee();
    await secours(gestionnaire.agent, journee, { motif: 'volé', id_destinataire: gestionnaire.user.id, montant: 35000 });
    await expect(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 1 })).rejects.toThrow(/clôturée/);
  });
});

describe('journée oubliée d\'un jour précédent', () => {
  test('bandeau « Journées non clôturées » ; la clôture de secours débloque la demande du jour', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    const journee = await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: hier });
    await ChargementRevendeur.create({ id_journee: journee.id, quantite_demandee: 300, quantite: 300, bonus: 12, statut: 'chargee', id_user_demande: revendeur.id });
    await expect(jr.demander({ id_revendeur: revendeur.id, quantite: 500 })).rejects.toThrow(/Clôturez d’abord/);

    const html = (await gestionnaire.agent.get('/journees-revendeur/index')).text;
    expect(html).toContain('id="journeesOubliees"');
    expect(html).toContain(`/journees-revendeur/secours/${journee.id}`);

    await secours(gestionnaire.agent, journee, { motif: 'téléphone en panne depuis hier' });
    expect((await journee.reload()).statut).toBe('cloturee');
    await expect(jr.demander({ id_revendeur: revendeur.id, quantite: 500 })).resolves.toBeTruthy();
  });
});
