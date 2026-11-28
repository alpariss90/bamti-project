// Étape 4, fonctionnalité 8 : retrait avec la carte client — débit dès le bon + bon d'enlèvement (carte prépayée, au
// nom du client), sans vente ; stock inchangé jusqu'au scan de l'usine ; bon imprimé (QR, ancien solde → retiré →
// reste, dernier chargement), réimpression ; refus (au-delà du solde, solde épuisé) ; remise partielle (le reste du
// bon reste valable) ; annulation (admin, gestionnaire, motif, pas après une remise : les sachets reviennent) ; droits.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const stockEau = require('../../services/stockEau');

const { Vente, BonEnlevement, CarteMouvement, StockSachetEntree } = db;

let admin;
let caissier;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  const client = await creerClient({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  carte = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.user.id }))[0].carte;
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  await caissier.agent.post('/caisse-cartes/charger').type('form').send({ numero: carte.numero, quantite: 100, prix_unitaire: 50 });
});

// Dotation et retrait créent des bons : ils exigent les bons d'enlèvement activés (Étape 4 F10)
const STOCK = require('../../config/stock');
const bonsActifsAvant = STOCK.bonsActifs;
beforeAll(() => { STOCK.bonsActifs = true; });
afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const retirer = (agent, quantite) => agent.post('/caisse-cartes/retirer').type('form').send({ numero: carte.numero, quantite });
const fiche = agent => agent.get(`/caisse-cartes/lire?numero=${carte.numero}`);
const texte = async (agent, res) => (await pageApres(agent, res)).text;

describe('retirer', () => {
  test('débit dès le bon (100 → 90), bon carte prépayée au nom du client, sans vente ; stock inchangé ; bon imprimé', async () => {
    const stockAvant = (await stockEau.calculerStocks()).physique;
    const res = await retirer(caissier.agent, 10);
    const bon = await BonEnlevement.findOne();
    expect(res.headers.location).toBe(`/caisse-cartes/bon-client/${bon.id}?imprimer=1`);
    expect(bon).toMatchObject({ origine_type: 'carte_prepaye', id_carte: carte.id, id_client: carte.id_client, quantite_due: 10, beneficiaire: 'Carte — Boutique Ali' });
    expect(await CarteMouvement.findOne({ where: { type: 'retrait' } })).toMatchObject({ quantite: 10, effet_solde: -10, id_bon: bon.id, id_user: caissier.user.id });
    expect((await carte.reload()).solde_sachets).toBe(90);
    expect(await Vente.count()).toBe(1); // seulement le chargement
    expect((await stockEau.calculerStocks()).physique).toBe(stockAvant);

    const html = (await caissier.agent.get(res.headers.location)).text;
    expect(html).toContain(`data-bon="${bon.code}"`);
    expect(html).toContain('<svg');
    expect(html).toContain('Boutique Ali');
    expect(html).toContain('data-avant="100"');
    expect(html).toContain('data-apres="90"');
    expect(html).toContain('Dernier chargement');
  });

  test('au-delà du solde : refusé, rien n’est créé ; solde épuisé : pas de formulaire', async () => {
    expect(await texte(caissier.agent, await retirer(caissier.agent, 101))).toContain('Solde insuffisant');
    expect(await BonEnlevement.count()).toBe(0);
    expect(await texte(caissier.agent, await retirer(caissier.agent, 0))).toMatch(/quantité|entier/i);
    expect(await BonEnlevement.count()).toBe(0);
    let html = (await fiche(caissier.agent)).text;
    expect(html).toContain('id="formRetirer"');
    await retirer(caissier.agent, 100);
    html = (await fiche(caissier.agent)).text;
    expect(html).not.toContain('id="formRetirer"');
    expect(html).toContain('data-solde-epuise="1"');
    expect((await carte.reload()).solde_sachets).toBe(0);
  });

  test('le récapitulatif reste celui du moment du bon (réimpression après un autre retrait)', async () => {
    await retirer(caissier.agent, 10);
    await retirer(caissier.agent, 30);
    const [b1, b2] = await BonEnlevement.findAll({ order: [['id', 'ASC']] });
    const h1 = (await caissier.agent.get(`/caisse-cartes/bon-client/${b1.id}`)).text;
    expect(h1).toContain('data-avant="100"');
    expect(h1).toContain('data-apres="90"');
    const h2 = (await caissier.agent.get(`/caisse-cartes/bon-client/${b2.id}`)).text;
    expect(h2).toContain('data-avant="90"');
    expect(h2).toContain('data-apres="60"');
  });
});

describe('à l’usine', () => {
  test('remise partielle : le reste du bon reste valable, le solde de la carte ne bouge pas ; le stock baisse au scan', async () => {
    await retirer(caissier.agent, 15);
    const bon = await BonEnlevement.findOne();
    const stockAvant = (await stockEau.calculerStocks()).physique;
    await stockEau.enlever({ id_bon: bon.id, quantite: 10, id_user: admin.user.id, source: 'mobile' });
    expect((await stockEau.calculerStocks()).physique).toBe(stockAvant - 10);
    expect(stockEau.resteBon(await bon.reload())).toBe(5);
    expect((await carte.reload()).solde_sachets).toBe(85);
    expect((await caissier.agent.get(`/caisse-cartes/bon-client/${bon.id}`)).text).toContain('reste sur ce bon : <strong>5</strong>');
  });
});

describe('derniers bons, annuler', () => {
  test('annuler (admin, gestionnaire, motif) : les sachets reviennent ; caissier refusé ; pas après une remise', async () => {
    await retirer(caissier.agent, 20);
    const bon = await BonEnlevement.findOne();
    let html = (await fiche(admin.agent)).text;
    expect(html).toContain('id="bonsClient"');
    expect(html).toContain(`/caisse-cartes/bon-client/${bon.id}`);
    expect(html).toContain(`data-annuler="${bon.code}"`);
    expect((await fiche(caissier.agent)).text).not.toContain(`data-annuler="${bon.code}"`);

    expect((await caissier.agent.post(`/caisse-cartes/bon-client/${bon.id}/annuler`).type('form').send({ motif: 'x' })).headers.location).toBe('/dashboard/index');
    expect(await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon-client/${bon.id}/annuler`).type('form').send({ motif: '' }))).toContain('motif');
    const gestionnaire = await connecterWeb('gestionnaire');
    expect(await texte(gestionnaire.agent, await gestionnaire.agent.post(`/caisse-cartes/bon-client/${bon.id}/annuler`).type('form').send({ motif: 'client parti' }))).toContain('reviennent sur la carte');
    expect((await bon.reload()).statut).toBe('annule');
    expect((await carte.reload()).solde_sachets).toBe(100);
    expect((await admin.agent.get(`/caisse-cartes/bon-client/${bon.id}`)).text).toContain('BON ANNULÉ');
    expect(await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon-client/${bon.id}/annuler`).type('form').send({ motif: 'encore' }))).toContain('déjà annulé');

    await retirer(caissier.agent, 10);
    const bon2 = await BonEnlevement.findOne({ where: { statut: 'ouvert' } });
    await stockEau.enlever({ id_bon: bon2.id, quantite: 2, id_user: admin.user.id });
    html = await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon-client/${bon2.id}/annuler`).type('form').send({ motif: 'x' }));
    expect(html).toContain('ne peut plus être annulé');
    expect((await carte.reload()).solde_sachets).toBe(90);
    expect((await comptes.verifierSoldes()).length).toBe(0);
  });
});

describe('droits', () => {
  test('caissier, gestionnaire, admin retirent ; magasinier refusé ; un bon de famille n’est pas un bon client', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    await retirer(gestionnaire.agent, 5);
    await retirer(admin.agent, 5);
    expect(await BonEnlevement.count()).toBe(2);
    const magasinier = await connecterWeb('magasinier');
    expect((await retirer(magasinier.agent, 5)).headers.location).toBe('/dashboard/index');
    expect(await BonEnlevement.count()).toBe(2);
    const autre = await stockEau.creerBon({ origine_type: 'vente', quantite: 3 });
    expect((await admin.agent.get(`/caisse-cartes/bon-client/${autre.id}`)).headers.location).toBe('/caisse-cartes/lire');
  });
});
