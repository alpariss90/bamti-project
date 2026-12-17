// Étape 3, fonctionnalité 2 : les commandes passent aux bons (services/commandesBons.js, commandeController) —
// bon à la création ; modification / annulation tant que rien n'est parti ; validation = vente du LIVRÉ (tournées),
// livreur repris des tournées, reste abandonné (bon clôturé), stock non touché ; avant la bascule : comme avant ;
// script des commandes en attente le jour de la bascule.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer, creerTourneeSansBonus } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const { creerBonsManquants } = require('../../services/commandesBons');
const STOCK = require('../../config/stock');

const { Commande, BonEnlevement, Vente, StockSachetSortie, StockSachetEntree } = db;

let admin;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme (téléphone obligatoire)
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Chaque envoi lit sa page de réponse (le message affiché est celui de CET envoi)
const message = async res => (await pageApres(admin.agent, res)).text;
const poster = async (url, donnees = {}) => message(await admin.agent.post(url).type('form').send(donnees));
const creerCommande = (quantite = 100, extra = {}) =>
  poster('/commandes/createOrUpdate', { id_client: client.id, quantite, prix_unitaire: 350, date_commande: aujourdhui(), ...extra });
const derniere = () => Commande.findOne({ order: [['id', 'DESC']] });
const bonDe = c => BonEnlevement.findOne({ where: { origine_type: 'commande', origine_id: c.id } });
const valider = (c, extra = {}) => poster(`/commandes/valider/${c.id}`, { date_paiement: aujourdhui(), montant_recu: 0, ...extra });

// Tournée complète : départ (tout), retour avec « ramene » sachets
async function livrer(bon, ramene, livreur = 'Issa Moussa') {
  const t = await creerTourneeSansBonus({ type: 'commande', ids_bons: [bon.id], livreur, id_user: admin.user.id });
  await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
  await tournees.retour({ id_tournee: t.id, ramenes: { [t.lignes[0].id]: ramene }, id_user: admin.user.id });
  return t;
}

describe('avant la bascule : comme avant', () => {
  test('pas de bon ; la validation sort la quantité commandée ; livreur obligatoire', async () => {
    await creerCommande(100);
    const c = await derniere();
    expect(await bonDe(c)).toBeNull();
    expect(await (valider(c))).toContain('livreur est obligatoire');
    await valider(c, { livreur: 'Moussa' });
    expect((await c.reload()).statut).toBe('livrée');
    expect(await StockSachetSortie.sum('quantite')).toBe(100);
    expect((await Vente.findOne()).quantite).toBe(100);
  });
});

describe('après la bascule', () => {
  beforeEach(() => { STOCK.bonsActifs = true; });

  test('création : bon de la quantité commandée, au nom du client ; réservé, rien ne sort', async () => {
    const page = await (creerCommande(100));
    const c = await derniere();
    const bon = await bonDe(c);
    expect(bon).toMatchObject({ quantite_due: 100, quantite_enlevee: 0, statut: 'ouvert', id_client: client.id, beneficiaire: 'Boutique Ali' });
    expect(page).toContain(`Bon d’enlèvement n° ${stockEau.formaterCode(bon.code)}`);
    expect(await stockEau.calculerStocks()).toMatchObject({ physique: 5000, engage: 100, disponible: 4900 });
  });

  test('modification : le bon suit (quantité, client) ; refusée dès que la commande est sur une feuille ou entamée', async () => {
    await creerCommande(100);
    const c = await derniere();
    const autre = await creerClient({ nom: 'Maison', prenom: 'Halima' });
    await poster('/commandes/createOrUpdate', { id: c.id, id_client: autre.id, quantite: 120, prix_unitaire: 350, date_commande: aujourdhui() });
    expect(await bonDe(c)).toMatchObject({ quantite_due: 120, id_client: autre.id, beneficiaire: 'Maison Halima' });

    const t = await creerTourneeSansBonus({ type: 'commande', ids_bons: [(await bonDe(c)).id], livreur: 'Issa', id_user: admin.user.id });
    const page = await poster('/commandes/createOrUpdate', { id: c.id, id_client: autre.id, quantite: 50, prix_unitaire: 350, date_commande: aujourdhui() });
    expect(page).toContain(`sur la feuille de tournée n° ${stockEau.formaterCode(t.code)}`);
    expect((await c.reload()).quantite).toBe(120);

    await tournees.annulerTournee({ id_tournee: t.id, motif: 'test', id_user: admin.user.id });
    await stockEau.enlever({ id_bon: (await bonDe(c)).id, quantite: 10, id_user: admin.user.id });
    expect(await poster('/commandes/createOrUpdate', { id: c.id, id_client: autre.id, quantite: 50, prix_unitaire: 350, date_commande: aujourdhui() })).toContain('déjà partis');
  });

  test('suppression = annulation (commande et bon) tant que rien n’est parti ; refusée sinon', async () => {
    await creerCommande(100);
    const c = await derniere();
    expect(await poster(`/commandes/delete/${c.id}`)).toContain('annulée');
    expect((await c.reload()).statut).toBe('annulée');
    expect((await bonDe(c)).statut).toBe('annule');
    expect((await stockEau.calculerStocks()).engage).toBe(0);

    await creerCommande(40);
    const c2 = await derniere();
    await livrer(await bonDe(c2), 0);
    expect(await poster(`/commandes/delete/${c2.id}`)).toContain('déjà partis');
    expect((await c2.reload()).statut).toBe('en attente');
  });

  test('validation refusée : rien livré, ou tournée pas encore rentrée', async () => {
    await creerCommande(100);
    const c = await derniere();
    expect(await (valider(c))).toContain('Rien n’a encore été livré');
    const t = await creerTourneeSansBonus({ type: 'commande', ids_bons: [(await bonDe(c)).id], livreur: 'Issa', id_user: admin.user.id });
    await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    expect(await (valider(c))).toContain('partie, pas encore rentrée');
    expect((await c.reload()).statut).toBe('en attente');
    expect(await Vente.count()).toBe(0);
  });

  test('validation : vente du LIVRÉ, reste abandonné (bon clôturé), stock non touché', async () => {
    // Une commande ne se livre plus en partie en tournée (bonus F4) : ici 80 retirés à l'usine
    await creerCommande(100);
    const c = await derniere();
    const bon = await bonDe(c);
    await stockEau.enlever({ id_bon: bon.id, quantite: 80, id_user: admin.user.id });
    const physiqueAvant = (await stockEau.calculerStocks()).physique;
    expect(physiqueAvant).toBe(4920);

    const page = await (valider(c, { montant_recu: 10000, livreur: 'Ali lui-même' }));
    expect(page).toContain('80 sachet(s) livré(s) sur 100 : le reste est abandonné');
    expect(await c.reload()).toMatchObject({ statut: 'livrée', livreur: 'Ali lui-même' });
    expect(await Vente.findOne()).toMatchObject({ quantite: 80, bonus: 0, montant: 80 * 350, livreur: 'Ali lui-même', type_vente: 'livrer' });
    expect((await bon.reload()).statut).toBe('cloture');
    expect(await StockSachetSortie.count()).toBe(0);
    expect(await stockEau.calculerStocks()).toMatchObject({ physique: physiqueAvant, engage: 0 });

    expect(await (valider(c))).toContain('déjà terminée ou annulée');
    expect(await Vente.count()).toBe(1);
  });

  test('tout revenu puis livrée par une 2e tournée : livreur de la 2e ; retrait à l’usine sans tournée : « Retrait à l’usine »', async () => {
    await creerCommande(100);
    const c = await derniere();
    await livrer(await bonDe(c), 100, 'Issa'); // tout revient
    await livrer(await bonDe(c), 0, 'Moussa'); // tout livré
    await valider(c);
    expect(await c.reload()).toMatchObject({ livreur: 'Moussa' });
    expect(await Vente.findOne()).toMatchObject({ quantite: 100, bonus: 0, livreur: 'Moussa' });

    await creerCommande(30);
    const c2 = await derniere();
    await stockEau.enlever({ id_bon: (await bonDe(c2)).id, quantite: 30, id_user: admin.user.id });
    await valider(c2);
    expect((await c2.reload()).livreur).toBe('Retrait à l’usine');
  });

  test('liste des commandes : bon et livré affichés ; feuille en cours à la place de « Valider »', async () => {
    await creerCommande(100);
    const c = await derniere();
    const bon = await bonDe(c);
    let html = (await admin.agent.get('/commandes/index')).text;
    expect(html).toContain(`data-bon="${bon.code}"`);
    expect(html).toContain('Rien n’a encore été livré');
    const t = await creerTourneeSansBonus({ type: 'commande', ids_bons: [bon.id], livreur: 'Issa', id_user: admin.user.id });
    html = (await admin.agent.get('/commandes/index')).text;
    expect(html).toContain(`Sur la feuille n° ${stockEau.formaterCode(t.code)} (pas encore partie)`);
  });
});

describe('le jour de la bascule : bons des commandes en attente', () => {
  test('un bon par commande en attente sans bon ; relancer ne crée rien ; livrées et annulées ignorées', async () => {
    await creerCommande(100); // avant la bascule : sans bon
    await creerCommande(50);
    const livree = await derniere();
    await livree.update({ statut: 'livrée' });
    expect(await creerBonsManquants()).toBe(1);
    expect(await creerBonsManquants()).toBe(0);
    const bon = await BonEnlevement.findOne();
    expect(bon).toMatchObject({ origine_type: 'commande', quantite_due: 100, beneficiaire: 'Boutique Ali' });
  });
});

describe('droit de valider une commande (admin et gestionnaire seulement)', () => {
  test('le caissier ne voit pas « Valider » et la validation lui est refusée ; le gestionnaire peut', async () => {
    await creerCommande(100);
    const c = await derniere();

    const caissier = await connecterWeb('caissier');
    expect((await caissier.agent.get('/commandes/index')).text).not.toContain('onclick="ouvrirValidation(this)"');
    const res = await caissier.agent.post(`/commandes/valider/${c.id}`).type('form')
      .send({ date_paiement: aujourdhui(), montant_recu: 0, livreur: 'Moussa' });
    expect(res.headers.location).toBe('/');
    expect((await c.reload()).statut).toBe('en attente');

    const gestionnaire = await connecterWeb('gestionnaire');
    expect((await gestionnaire.agent.get('/commandes/index')).text).toContain('onclick="ouvrirValidation(this)"');
  });
});
