// Étape 4, fonctionnalité 4 : dotation de la famille à la caisse — bon (origine carte famille, au nom du membre) et
// dotation ensemble, comptée dès le bon ; refus (au-delà, sans plafond, épuisé : rien n'est créé) ; bon imprimé
// (QR, récapitulatif), réimpression ; remise partielle à l'usine (le reste du bon reste valable) ; annulation (admin,
// gestionnaire ; pas après une remise) ; droits (caissier, gestionnaire, admin dotent).
const { viderBase, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const stockEau = require('../../services/stockEau');

const { MembreFamille, BonEnlevement, CarteMouvement, StockSachetEntree, Vente } = db;

let admin;
let caissier;
let membre;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true, plafond_jour: 20, plafond_mois: 300 });
  carte = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.user.id }))[0].carte;
});

// Dotation et retrait créent des bons : ils exigent les bons d'enlèvement activés (Étape 4 F10)
const STOCK = require('../../config/stock');
const bonsActifsAvant = STOCK.bonsActifs;
beforeAll(() => { STOCK.bonsActifs = true; });
afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const doter = (agent, quantite) => agent.post('/caisse-cartes/doter').type('form').send({ numero: carte.numero, quantite });
const texte = async (agent, res) => (await pageApres(agent, res)).text;

describe('doter un membre', () => {
  test('bon (carte famille, au nom du membre) + dotation, sans vente ; imprimé avec QR et récapitulatif', async () => {
    const res = await doter(caissier.agent, 15);
    const bon = await BonEnlevement.findOne();
    expect(res.headers.location).toBe(`/caisse-cartes/bon/${bon.id}?imprimer=1`);
    expect(bon).toMatchObject({ origine_type: 'carte_famille', origine_id: membre.id, id_carte: carte.id, quantite_due: 15, beneficiaire: 'Famille — Issa Awa' });
    expect(await CarteMouvement.findOne({ where: { type: 'dotation' } })).toMatchObject({ quantite: 15, id_bon: bon.id, id_user: caissier.user.id });
    expect(await Vente.count()).toBe(0);
    const html = (await caissier.agent.get(res.headers.location)).text;
    expect(html).toContain(`data-bon="${bon.code}"`);
    expect(html).toContain('<svg');
    expect(html).toContain('Issa Awa');
    expect(html).toContain('id="recapitulatif"');
    expect(html).toMatch(/Aujourd’hui<\/td><td class="n">20<\/td><td class="n">15<\/td><td class="n"><strong>5<\/strong>/);
  });

  test('compté dès le bon : un second bon au-delà est refusé, rien n’est créé', async () => {
    await doter(caissier.agent, 15);
    const page = await texte(caissier.agent, await doter(caissier.agent, 6));
    expect(page).toContain('Au plus 5 sachet(s) aujourd’hui');
    expect(await BonEnlevement.count()).toBe(1);
    expect(await CarteMouvement.count({ where: { type: 'dotation' } })).toBe(1);
  });

  test('sans plafond ou épuisé : pas de formulaire, refus côté serveur aussi', async () => {
    await membre.update({ plafond_jour: null, plafond_mois: null });
    let html = (await caissier.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text;
    expect(html).not.toContain('id="formDoter"');
    expect(await texte(caissier.agent, await doter(caissier.agent, 1))).toContain('Aucune quantité n’a encore été réglée');
    await membre.update({ plafond_jour: 20 });
    html = (await caissier.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text;
    expect(html).toContain('id="formDoter"');
    expect(await BonEnlevement.count()).toBe(0);
  });

  test('l’admin et le gestionnaire dotent aussi (client pris en charge quand il y a du monde)', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    await doter(gestionnaire.agent, 5);
    await doter(admin.agent, 5);
    expect(await BonEnlevement.count()).toBe(2);
  });
});

describe('à l’usine', () => {
  test('remise partielle : le reste du bon reste valable ; la quantité reste comptée', async () => {
    await doter(caissier.agent, 15);
    const bon = await BonEnlevement.findOne();
    await stockEau.enlever({ id_bon: bon.id, quantite: 10, id_user: admin.user.id, source: 'mobile' });
    expect(stockEau.resteBon(await bon.reload())).toBe(5);
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(5);
    expect((await caissier.agent.get(`/caisse-cartes/bon/${bon.id}`)).text).toContain('reste sur ce bon : <strong>5</strong>');
  });
});

describe('derniers bons, réimprimer, annuler', () => {
  test('la fiche liste les derniers bons ; annuler (gestion, motif) rend la quantité ; pas après une remise', async () => {
    await doter(caissier.agent, 15);
    const bon = await BonEnlevement.findOne();
    let html = (await admin.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text;
    expect(html).toContain('id="bonsFamille"');
    expect(html).toContain(`/caisse-cartes/bon/${bon.id}`);
    expect(html).toContain(`data-annuler="${bon.code}"`);
    expect((await caissier.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text).not.toContain(`data-annuler="${bon.code}"`);

    const refus = await caissier.agent.post(`/caisse-cartes/bon/${bon.id}/annuler`).type('form').send({ motif: 'x' });
    expect(refus.headers.location).toBe('/dashboard/index');
    expect(await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon/${bon.id}/annuler`).type('form').send({ motif: '' }))).toContain('motif');
    expect(await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon/${bon.id}/annuler`).type('form').send({ motif: 'membre absent' }))).toContain('redevient disponible');
    expect((await bon.reload()).statut).toBe('annule');
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(20);
    expect((await admin.agent.get(`/caisse-cartes/bon/${bon.id}`)).text).toContain('BON ANNULÉ');

    await doter(caissier.agent, 10);
    const bon2 = await BonEnlevement.findOne({ where: { statut: 'ouvert' } });
    await stockEau.enlever({ id_bon: bon2.id, quantite: 2, id_user: admin.user.id });
    html = await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon/${bon2.id}/annuler`).type('form').send({ motif: 'x' }));
    expect(html).toContain('ne peut plus être annulé');
  });
});
