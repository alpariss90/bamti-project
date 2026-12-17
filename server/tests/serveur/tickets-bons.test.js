// Étape 3, fonctionnalité 8 : tickets et bons d'enlèvement — bon à la création ; la caissière remet le bon (fiche
// avec QR, qui et quand) ; l'usine retire : « LIVRE » automatique (et retour possible tant que la vente n'est pas
// faite) ; « Effectuer vente » = vente du RETIRÉ, sans toucher au stock, reste abandonné ; refus si rien retiré ;
// modification / annulation tant que rien n'est retiré ; ticket sans bon après la bascule : vente sans sortie ;
// script des tickets non livrés ; avant la bascule : comme avant.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const { creerBonsManquants } = require('../../services/ticketsBons');
const STOCK = require('../../config/stock');

const { Ticket, BonEnlevement, Vente, StockSachetSortie, StockSachetEntree } = db;

let admin;
let caissier;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' });
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  STOCK.bonsActifs = true;
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
const poster = async (agent, url, donnees = {}) => texte(agent, await agent.post(url).type('form').send(donnees));
async function ouvrirTicket(quantite = 100) {
  await poster(admin.agent, '/tickets/createOrUpdate', { id_client: client.id, quantite, bonus: quantite >= 50 ? 0 : '', nom_chauffeur: 'Moussa Garba', marque_voiture: 'Toyota AB 1234' });
  return Ticket.findOne({ order: [['id', 'DESC']] });
}
const bonDe = t => BonEnlevement.findOne({ where: { origine_type: 'ticket', origine_id: t.id } });
const vendre = (t, extra = {}) => poster(admin.agent, `/tickets/vente/${t.id}`, { date_paiement: aujourdhui(), montant_recu: 0, ...extra });

describe('ticket avec bon (après la bascule)', () => {
  test('ouverture : bon de la quantité, au nom du client avec la personne et la voiture ; rien ne sort', async () => {
    const t = await ouvrirTicket(100);
    expect(t.statut).toBe('NON LIVRE');
    const bon = await bonDe(t);
    expect(bon).toMatchObject({ quantite_due: 100, statut: 'ouvert', beneficiaire: 'Boutique Ali — Moussa Garba, Toyota AB 1234' });
    expect(await stockEau.calculerStocks()).toMatchObject({ physique: 5000, engage: 100 });
  });

  test('la caissière remet le bon : « BON REMIS », qui et quand, fiche avec QR ; pas deux fois', async () => {
    const t = await ouvrirTicket(100);
    const html = (await caissier.agent.get('/tickets/index')).text;
    expect(html).toContain('data-action="remettre"');
    const res = await caissier.agent.post(`/tickets/livre/${t.id}`);
    expect(res.headers.location).toBe(`/tickets/${t.id}/bon?imprimer=1`);
    expect(await t.reload()).toMatchObject({ statut: 'BON REMIS', id_user_remise: caissier.user.id });
    expect(t.date_remise_bon).not.toBeNull();
    const fiche = (await caissier.agent.get(res.headers.location)).text;
    const bon = await bonDe(t);
    expect(fiche).toContain(`data-bon="${bon.code}"`);
    expect(fiche).toContain('<svg');
    expect(fiche).toContain('Moussa Garba');
    expect(fiche).toContain('Toyota AB 1234');
    expect(fiche).toContain(caissier.user.nom);
    expect(await texte(caissier.agent, await caissier.agent.post(`/tickets/livre/${t.id}`))).toContain('déjà été remis');
  });

  test('retrait complet à l’usine : « LIVRE » automatique ; un retour le remet « BON REMIS »', async () => {
    const t = await ouvrirTicket(100);
    await caissier.agent.post(`/tickets/livre/${t.id}`);
    const bon = await bonDe(t);
    await stockEau.enlever({ id_bon: bon.id, quantite: 100, id_user: admin.user.id, source: 'mobile' });
    expect(await t.reload()).toMatchObject({ statut: 'LIVRE' });
    expect(t.date_livraison).not.toBeNull();
    await stockEau.retourner({ id_bon: bon.id, quantite: 10, id_user: admin.user.id, motif: 'Le client a rendu des sachets' });
    expect(await t.reload()).toMatchObject({ statut: 'BON REMIS', date_livraison: null });
  });

  test('« Effectuer vente » : vente du RETIRÉ, reste abandonné, stock non touché ; refusée si rien retiré', async () => {
    const t = await ouvrirTicket(100);
    expect(await vendre(t)).toContain('Rien n’a encore été retiré');
    const bon = await bonDe(t);
    await stockEau.enlever({ id_bon: bon.id, quantite: 80, id_user: admin.user.id }); // manque de stock : 80 seulement
    const physique = (await stockEau.calculerStocks()).physique;
    await vendre(t, { montant_recu: 1000 });
    expect(await t.reload()).toMatchObject({ statut: 'VENTE EFFECTUEE' });
    expect((await Vente.findOne()).quantite).toBe(80);
    expect((await bon.reload()).statut).toBe('cloture');
    expect(await StockSachetSortie.count()).toBe(0);
    expect(await stockEau.calculerStocks()).toMatchObject({ physique, engage: 0 });
    expect(await vendre(t)).toContain('déjà vendu ou annulé');
  });

  test('modification (le bon suit) et annulation tant que rien n’est retiré ; refusées ensuite', async () => {
    const t = await ouvrirTicket(100);
    await poster(admin.agent, '/tickets/createOrUpdate', { id: t.id, id_client: client.id, quantite: 120, bonus: 0, nom_chauffeur: 'Issa', marque_voiture: 'Hilux' });
    expect(await bonDe(t)).toMatchObject({ quantite_due: 120, beneficiaire: 'Boutique Ali — Issa, Hilux' });
    expect(await poster(admin.agent, `/tickets/delete/${t.id}`)).toContain('annulé');
    expect((await t.reload()).statut).toBe('ANNULE');
    expect((await bonDe(t)).statut).toBe('annule');
    expect((await admin.agent.get('/tickets/index')).text).not.toContain(`data-ticket="${t.id}"`);

    const t2 = await ouvrirTicket(50);
    await stockEau.enlever({ id_bon: (await bonDe(t2)).id, quantite: 10, id_user: admin.user.id });
    expect(await poster(admin.agent, `/tickets/delete/${t2.id}`)).toContain('déjà été retirés');
    expect((await t2.reload()).statut).toBe('NON LIVRE');
  });
});

describe('le jour de la bascule', () => {
  test('script : un bon pour chaque ticket « NON LIVRE » sans bon ; ticket « LIVRE » sans bon : vente sans sortie de stock', async () => {
    STOCK.bonsActifs = false;
    const nonLivre = await ouvrirTicket(70);
    const livre = await ouvrirTicket(30);
    await caissier.agent.post(`/tickets/livre/${livre.id}`); // ancien « Livré »
    STOCK.bonsActifs = true;

    expect(await creerBonsManquants()).toBe(1);
    expect(await creerBonsManquants()).toBe(0);
    expect((await bonDe(nonLivre)).quantite_due).toBe(70);

    await vendre(livre);
    expect((await Vente.findOne()).quantite).toBe(30);
    expect(await StockSachetSortie.count()).toBe(0);
  });
});

describe('avant la bascule', () => {
  test('comme avant : pas de bon, « Livré », la vente sort le stock', async () => {
    STOCK.bonsActifs = false;
    const t = await ouvrirTicket(40);
    expect(await bonDe(t)).toBeNull();
    expect((await caissier.agent.get('/tickets/index')).text).toContain('data-action="livre"');
    await caissier.agent.post(`/tickets/livre/${t.id}`);
    expect((await t.reload()).statut).toBe('LIVRE');
    await vendre(t);
    expect(await StockSachetSortie.sum('quantite')).toBe(40);
  });
});
