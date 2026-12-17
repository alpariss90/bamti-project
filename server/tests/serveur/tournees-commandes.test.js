// Étape 3, fonctionnalité 3 : feuille « Commandes du jour » avec QR de tournée — imprimer = créer la tournée (commandes
// du jour et en retard sur une même feuille), feuille à imprimer (QR, lignes, colonnes à remplir), commande déjà sur
// une feuille non cochable, réimprimer (même QR), annuler (gestion, motif), chauffeur et immatriculation obligatoires,
// avant la bascule : page comme avant.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const STOCK = require('../../config/stock');

const { Commande, BonEnlevement, Tournee, StockSachetEntree } = db;

let admin;
let caissier;
let ali;
let halima;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme
  ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  halima = await creerClient({ nom: 'Maison', prenom: 'Halima' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const page = async (agent, res) => (await pageApres(agent, res)).text;
async function commande(client, quantite, date = aujourdhui()) {
  await pageApres(admin.agent, await admin.agent.post('/commandes/createOrUpdate').type('form')
    .send({ id_client: client.id, quantite, prix_unitaire: 350, date_commande: date }));
  return Commande.findOne({ order: [['id', 'DESC']] });
}
// Bonus clients F4 : 0 par défaut pour chaque commande (le champ est obligatoire à partir de 50 sachets)
const imprimer = (agent, ids, extra = {}) =>
  agent.post('/commandes/tournee').type('form').send({
    ids, livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE',
    ...Object.fromEntries([].concat(ids).map(id => [`bonus_${id}`, 0])), ...extra,
  });

describe('imprimer la feuille de tournée', () => {
  test('commande du jour + commande en retard sur une même feuille : tournée créée, feuille avec QR et lignes', async () => {
    const duJour = await commande(ali, 100);
    const enRetard = await commande(halima, 40, ajouterJours(aujourdhui(), -2));
    const res = await imprimer(admin.agent, [duJour.id, enRetard.id]);
    expect(res.status).toBe(302);
    const t = await Tournee.findOne();
    expect(res.headers.location).toBe(`/commandes/tournee/${t.id}/feuille?imprimer=1`);
    expect(t).toMatchObject({ type: 'commande', statut: 'preparee', livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE' });

    const html = (await caissier.agent.get(res.headers.location)).text;
    expect(html).toContain(`data-tournee="${t.code}"`);
    expect(html).toContain(`N° ${stockEau.formaterCode(t.code)}`);
    expect(html).toContain('<svg'); // QR
    expect(html).toContain('Boutique Ali');
    expect(html).toContain('Maison Halima');
    expect(html).toContain('Livré');
    expect(html).toContain('Signature du client');
    expect(html).toMatch(/Total \(2 clients\)[\s\S]*?140/);
    expect(html).toContain('Véhicule : <strong>AB 1234 NE</strong>');
  });

  test('commande livrée en partie : la feuille porte son reste', async () => {
    const c = await commande(ali, 100);
    const bon = await BonEnlevement.findOne({ where: { origine_id: c.id } });
    await stockEau.enlever({ id_bon: bon.id, quantite: 30, id_user: admin.user.id });
    await imprimer(admin.agent, [c.id]);
    const t = await tournees.trouverTournee((await Tournee.findOne()).code);
    expect(t.lignes[0].quantite_prevue).toBe(70);
  });

  test('refus : rien coché, chauffeur ou immatriculation manquants, commande déjà sur une feuille non rentrée', async () => {
    const c = await commande(ali, 100);
    expect(await page(admin.agent, await imprimer(admin.agent, []))).toContain('Cochez au moins une commande');
    expect(await page(admin.agent, await imprimer(admin.agent, [c.id], { immatriculation: '' }))).toContain('immatriculation du véhicule sont obligatoires');
    await imprimer(admin.agent, [c.id]);
    const t = await Tournee.findOne();
    expect(await page(admin.agent, await imprimer(admin.agent, [c.id]))).toContain(`déjà sur la feuille n° ${stockEau.formaterCode(t.code)}`);
    expect(await Tournee.count()).toBe(1);
  });

  test('page « Commandes du jour » : commande sur une feuille non cochable ; feuilles du jour avec réimprimer et annuler', async () => {
    const c = await commande(ali, 100);
    const libre = await commande(halima, 20);
    await imprimer(admin.agent, [c.id]);
    const t = await Tournee.findOne();
    const html = (await admin.agent.get('/commandes/jour')).text;
    expect(html).toContain('id="btnFeuilleTournee"');
    expect(html).toMatch(new RegExp(`value="${c.id}" disabled`));
    expect(html).not.toMatch(new RegExp(`value="${libre.id}" disabled`));
    expect(html).toContain(`Sur la feuille n° ${stockEau.formaterCode(t.code)} (pas encore partie)`);
    expect(html).toContain(`data-feuille="${t.code}"`);
    expect(html).toContain(`/commandes/tournee/${t.id}/feuille`);
    expect(html).toContain(`data-annuler="${t.code}"`);
    // Le caissier réimprime mais n'annule pas
    const vueCaissier = (await caissier.agent.get('/commandes/jour')).text;
    expect(vueCaissier).toContain(`/commandes/tournee/${t.id}/feuille`);
    expect(vueCaissier).not.toContain(`data-annuler="${t.code}"`);
  });

  test('réimprimer : même feuille, même QR ; annuler : motif obligatoire, gestion seulement, commandes libérées', async () => {
    const c = await commande(ali, 100);
    await imprimer(admin.agent, [c.id]);
    const t = await Tournee.findOne();
    expect((await admin.agent.get(`/commandes/tournee/${t.id}/feuille`)).text).toContain(`data-tournee="${t.code}"`);
    expect(await Tournee.count()).toBe(1);

    const refus = await caissier.agent.post(`/commandes/tournee/${t.id}/annuler`).type('form').send({ motif: 'x' });
    expect(refus.headers.location).toBe('/');
    expect(await page(admin.agent, await admin.agent.post(`/commandes/tournee/${t.id}/annuler`).type('form').send({ motif: '' }))).toContain('motif');
    expect(await page(admin.agent, await admin.agent.post(`/commandes/tournee/${t.id}/annuler`).type('form').send({ motif: 'imprimante bloquée' }))).toContain('annulée');
    expect((await t.reload()).statut).toBe('annulee');
    await imprimer(admin.agent, [c.id]); // la commande repart
    expect(await Tournee.count({ where: { statut: 'preparee' } })).toBe(1);
  });

  test('feuille partie : plus d’annulation', async () => {
    const c = await commande(ali, 100);
    await imprimer(admin.agent, [c.id]);
    const t = await Tournee.findOne();
    await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    expect(await page(admin.agent, await admin.agent.post(`/commandes/tournee/${t.id}/annuler`).type('form').send({ motif: 'x' }))).toContain('Enregistrez son retour');
  });
});

describe('avant la bascule', () => {
  test('page « Commandes du jour » comme avant (impression du tableau, pas de feuille de tournée)', async () => {
    STOCK.bonsActifs = false;
    await commande(ali, 100);
    const html = (await admin.agent.get('/commandes/jour')).text;
    expect(html).not.toContain('id="btnFeuilleTournee"');
    expect(html).not.toContain('id="feuillesDuJour"');
    expect(html).toContain('id="btnImprimerSelectionJour"');
  });
});
