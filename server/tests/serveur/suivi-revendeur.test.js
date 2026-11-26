// Étape 1 bis, fonctionnalité 9 : suivi des revendeurs (/revendeurs/sync), rattrapage des anciennes données (admin),
// dettes (/revendeurs/dettes), à vérifier (/revendeurs/verifier : anomalies, clôtures de secours ; admin).
const { viderBase, connecterWeb, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');
const { calculerCompteurs } = require('../../utils/menu');

const { Revendeur, JourneeRevendeur, ChargementRevendeur, RetourRevendeur, Vente, VenteTmp, PaiementTmp, ClientTmp, StockSachetEntree } = db;

const HIER = ajouterJours(aujourdhui(), -1);

let admin;
let gestionnaire;
let magasinier;
let revendeur;
let fiche;
let clientTel;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  magasinier = await connecterWeb('magasinier');
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  fiche = await Revendeur.create({ nom: 'Moussa', prenom: 'Ali', id_user: revendeur.id, gain_par_sachet: 5 });
  clientTel = await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Journée complète d'aujourd'hui : chargée 1 000 + 40, ventes et argent reçus, clôture, retour
async function journeeComplete({ vendu = 500, encaisse = 0, ramene = 500, bonusRamene = 20, secours = false } = {}) {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
  await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: chargement.id, id_user: magasinier.user.id });
  const v = await VenteTmp.create({ type_vente: 'livrer', quantite: vendu, type_paiement: 'echellonner', montant: vendu * 350, prix_unitaire: 350, date_vente: aujourdhui(), id_client: clientTel.id, user: revendeur.id });
  if (encaisse) await PaiementTmp.create({ id_vente: v.id, montant: encaisse, date: aujourdhui() });
  await jr.cloturer({
    id_revendeur: revendeur.id,
    id_destinataire: encaisse ? gestionnaire.user.id : null,
    montant: encaisse || undefined,
    par: secours ? 'gestionnaire' : 'revendeur',
    id_user: secours ? gestionnaire.user.id : revendeur.id,
    commentaire_cloture: secours ? 'téléphone volé' : null,
  });
  const journee = await JourneeRevendeur.findOne({ where: { date_journee: aujourdhui() } });
  if (ramene !== null) {
    await jr.enregistrerRetour({ id_journee: journee.id, ramene, bonus_ramene: bonusRamene, bonus_correct: true, id_user: magasinier.user.id });
  }
  return journee.reload();
}

// Retour d'hier avec une dette (créé directement)
async function detteHier(dette) {
  const j = await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: HIER, statut: 'controlee', cloture_par: 'revendeur' });
  return RetourRevendeur.create({ id_journee: j.id, charge: 300, bonus_charge: 12, vendu: 200, ramene: 100 - dette, bonus_ramene: 4, bonus_correct: true, manque_sachets: dette, dette, id_user: magasinier.user.id });
}

describe('suivi des revendeurs', () => {
  test('une ligne par journée : état, chiffres, remise, retour et dette', async () => {
    await journeeComplete({ vendu: 400, encaisse: 10000, ramene: 500 });
    const html = (await admin.agent.get('/revendeurs/sync')).text;
    expect(html).toContain('Suivi des revendeurs');
    expect(html).toContain('Ali Moussa');
    expect(html).toContain('Retour fait');
    expect(html).toMatch(/Dette : 100/);
    expect(html).toMatch(/10[\s  ]000 F → /);
    expect(html).toContain('En attente');
    expect(html).not.toContain('id="anciennesDonnees"');
  });

  test('clôture de secours signalée', async () => {
    await journeeComplete({ secours: true, ramene: null });
    expect((await gestionnaire.agent.get('/revendeurs/sync')).text).toMatch(/Secours : gestionnaire/);
  });

  test('accès : admin et gestionnaire ; pas le magasinier', async () => {
    expect((await gestionnaire.agent.get('/revendeurs/sync')).status).toBe(200);
    expect((await magasinier.agent.get('/revendeurs/sync')).status).toBe(302);
  });
});

describe('rattrapage des anciennes données (admin)', () => {
  async function ancienneVente() {
    const v = await VenteTmp.create({ type_vente: 'livrer', quantite: 20, type_paiement: 'total', montant: 7000, prix_unitaire: 350, date_vente: HIER, id_client: clientTel.id, user: revendeur.id });
    await PaiementTmp.create({ id_vente: v.id, montant: 7000, date: HIER });
  }

  test('vente envoyée sans journée : listée, l\'admin la valide', async () => {
    await ancienneVente();
    const html = (await admin.agent.get('/revendeurs/sync')).text;
    expect(html).toContain('id="anciennesDonnees"');
    expect(html).toContain('data-test="rattrapage"');
    const res = await admin.agent.post('/revendeurs/sync').type('form').send({ id_revendeur: fiche.id, date_sync: HIER });
    expect(res.text).toContain('Anciennes données validées');
    expect(await Vente.count()).toBe(1);
  });

  test('le gestionnaire voit la liste mais ne valide pas', async () => {
    await ancienneVente();
    expect((await gestionnaire.agent.get('/revendeurs/sync')).text).not.toContain('data-test="rattrapage"');
    const res = await gestionnaire.agent.post('/revendeurs/sync').type('form').send({ id_revendeur: fiche.id, date_sync: HIER });
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await Vente.count()).toBe(0);
  });

  test('une date qui a une journée revendeur : validation à la main refusée', async () => {
    await journeeComplete({ ramene: null });
    await VenteTmp.update({ is_sync: false }, { where: {} }); // même si des ventes semblaient en attente
    const res = await admin.agent.post('/revendeurs/sync').type('form').send({ id_revendeur: fiche.id, date_sync: aujourdhui() });
    expect(res.text).toContain('validées automatiquement à la clôture');
  });
});

describe('dettes', () => {
  test('total par revendeur, puis détail par jour', async () => {
    await journeeComplete({ vendu: 400, ramene: 500 }); // dette 100 aujourd'hui
    await detteHier(30);
    const html = (await gestionnaire.agent.get('/revendeurs/dettes')).text;
    expect(html).toContain('Ali Moussa');
    expect(html).toMatch(/id="totalDettes">130</);
    expect(html).toContain(`/revendeurs/dettes/${revendeur.id}`);

    const detail = (await gestionnaire.agent.get(`/revendeurs/dettes/${revendeur.id}`)).text;
    expect(detail).toMatch(/id="totalDetail">130</);
    expect(detail).toContain(HIER.split('-').reverse().join('/'));
  });

  test('filtre de période ; pas de dette : message', async () => {
    await detteHier(30);
    const html = (await gestionnaire.agent.get('/revendeurs/dettes').query({ du: aujourdhui(), au: aujourdhui() })).text;
    expect(html).toContain('Aucune dette sur cette période');
    expect(html).toContain('remboursement des dettes n\'est pas encore géré');
  });

  test('le magasinier n\'a pas accès aux dettes', async () => {
    expect((await magasinier.agent.get('/revendeurs/dettes')).status).toBe(302);
  });
});

describe('à vérifier (admin)', () => {
  test('anomalie et clôture de secours listées ; pastille ; « Marquer vérifiée » avec commentaire obligatoire', async () => {
    await journeeComplete({ vendu: 500, ramene: 530, secours: true }); // surplus 30 + clôture de secours
    expect((await calculerCompteurs('admin')).aVerifier).toBe(2);
    expect((await calculerCompteurs('gestionnaire')).aVerifier).toBeUndefined();

    const html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).toContain('id="tableAnomalies"');
    expect(html).toContain('id="tableSecours"');
    expect(html).toContain('téléphone volé');

    const retour = await RetourRevendeur.findOne();
    const journee = await JourneeRevendeur.findOne();
    let page = await pageApres(admin.agent, await admin.agent.post(`/revendeurs/verifier/anomalie/${retour.id}`).type('form').send({ commentaire: '' }));
    expect(page.text).toContain('commentaire obligatoire');
    expect((await retour.reload()).anomalie_verifiee_par).toBeNull();

    await admin.agent.post(`/revendeurs/verifier/anomalie/${retour.id}`).type('form').send({ commentaire: 'recompté : 30 de trop, erreur de saisie' });
    await admin.agent.post(`/revendeurs/verifier/secours/${journee.id}`).type('form').send({ commentaire: 'confirmé avec le revendeur' });
    expect(await retour.reload()).toMatchObject({ anomalie_verifiee_par: admin.user.id, anomalie_commentaire: 'recompté : 30 de trop, erreur de saisie' });
    expect((await journee.reload()).secours_verifie_par).toBe(admin.user.id);
    expect((await calculerCompteurs('admin')).aVerifier).toBe(0);

    page = await admin.agent.get('/revendeurs/verifier');
    expect(page.text).not.toContain('id="tableAnomalies"');
    expect(page.text).toContain('id="historiqueVerifications"');
    expect(page.text).toContain('confirmé avec le revendeur');
  });

  test('le gestionnaire n\'a pas accès', async () => {
    await journeeComplete({ vendu: 500, ramene: 530 });
    const retour = await RetourRevendeur.findOne();
    expect((await gestionnaire.agent.get('/revendeurs/verifier')).status).toBe(302);
    const res = await gestionnaire.agent.post(`/revendeurs/verifier/anomalie/${retour.id}`).type('form').send({ commentaire: 'x' });
    expect(res.headers.location).toBe('/dashboard/index');
    expect((await retour.reload()).anomalie_verifiee_par).toBeNull();
  });
});
