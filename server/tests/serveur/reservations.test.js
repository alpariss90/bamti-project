// Réservations et stock d'eau : sortie à la livraison (avant la bascule), bon d'enlèvement (après),
// « Marquer livrée » refusé tant que le bon n'est pas retiré, annulation de la vente d'une réservation.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Reservation, Vente, BonEnlevement, StockSachetSortie, StockSachetEntree } = db;

let admin;

beforeEach(async () => {
  await viderBase();
  await creerClient({ nom: 'Anonyme', prenom: 'Anonyme' }); // id 1 : client des réservations
  admin = await connecterWeb('admin');
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Les actions suivent la redirection comme un navigateur : le message affiché est consommé,
// sinon il resterait en attente et masquerait le message de l'action suivante.
async function reserver(champs = {}) {
  return pageApres(admin.agent, await admin.agent.post('/reservations/create').type('form').send({
    nom_prenom: 'Awa Issa', telephone: '90000000', adresse: 'Koubia', prix_unitaire: 350, qte: 200, date_livraison: aujourdhui(), ...champs,
  }));
}

async function annulerVente(reservation) {
  return pageApres(admin.agent, await admin.agent.post(`/ventes/annuler/${reservation.id_vente}`).type('form').send({ observation: 'erreur' }));
}

function livrer(reservation) {
  return admin.agent.post(`/reservations/livrer/${reservation.id}`).type('form').send({ nom_livreur: 'Moussa' });
}

describe('avant la bascule (ancien système)', () => {
  test('la réservation ne bouge pas le stock ; « livrée » le fait baisser', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    expect(await StockSachetSortie.count()).toBe(0);
    expect(await BonEnlevement.count()).toBe(0);

    await livrer(reservation);
    await reservation.reload();
    expect(reservation.is_livre).toBe(true);
    const sortie = await StockSachetSortie.findOne();
    expect(sortie).toMatchObject({ quantite: 200, id_vente: reservation.id_vente });
  });

  test('« livrée » deux fois : une seule sortie', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    await livrer(reservation);
    await livrer(reservation);
    expect(await StockSachetSortie.sum('quantite')).toBe(200);
  });

  test('vente de la réservation annulée : « livrée » refusée, pas de sortie', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    await annulerVente(reservation);
    const page = await pageApres(admin.agent, await livrer(reservation));
    expect(page.text).toContain('a été annulée');
    await reservation.reload();
    expect(reservation.is_livre).toBe(false);
    expect(await StockSachetSortie.count()).toBe(0);
  });

  test('annulation d\'une réservation non livrée : aucune restitution', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    await admin.agent.post(`/ventes/annuler/${reservation.id_vente}`).type('form').send({ observation: 'erreur' });
    expect(await Vente.count()).toBe(0);
    expect(await StockSachetEntree.count()).toBe(0);
  });

  test('annulation d\'une réservation livrée : les sachets sortis sont restitués', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    await livrer(reservation);
    await admin.agent.post(`/ventes/annuler/${reservation.id_vente}`).type('form').send({ observation: 'erreur' });
    expect(await StockSachetEntree.sum('quantite')).toBe(200);
  });
});

describe('après la bascule (stock réel)', () => {
  beforeEach(() => { STOCK.bonsActifs = true; });

  test('la réservation crée un bon « reservation », sans sortie de stock', async () => {
    const page = await pageApres(admin.agent, await reserver());
    const reservation = await Reservation.findOne();
    const bon = await BonEnlevement.findOne();
    expect(bon).toMatchObject({
      origine_type: 'reservation', origine_id: reservation.id, id_client: 1,
      beneficiaire: 'Awa Issa', quantite_due: 200, statut: 'ouvert',
    });
    expect(page.text).toContain(stockEau.formaterCode(bon.code));
    expect(await StockSachetSortie.count()).toBe(0);
  });

  test.each(['/reservations/index', '/reservations/jour', '/reservations/non-livrees'])('%s affiche le numéro du bon', async (adresse) => {
    await reserver();
    const bon = await BonEnlevement.findOne();
    const page = await admin.agent.get(adresse);
    expect(page.status).toBe(200);
    expect(page.text).toContain(stockEau.formaterCode(bon.code));
  });

  test.each(['/reservations/index', '/reservations/non-livrees'])('%s : le Bon de réservation imprimé reçoit le bon (QR)', async (adresse) => {
    await reserver();
    const bon = await BonEnlevement.findOne();
    const page = await admin.agent.get(adresse);
    expect(page.text).toContain('/js/bon-qr.js');
    expect(page.text).toMatch(new RegExp(`data-bon="[^"]*${bon.code}`));
  });

  test('« livrée » refusée tant que le bon n\'est pas entièrement retiré', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    const bon = await BonEnlevement.findOne();

    let page = await pageApres(admin.agent, await livrer(reservation));
    expect(page.text).toContain('Retirez d’abord les sachets');
    await reservation.reload();
    expect(reservation.is_livre).toBe(false);

    await stockEau.enlever({ id_bon: bon.id, quantite: 150, id_user: admin.user.id });
    await livrer(reservation);
    await reservation.reload();
    expect(reservation.is_livre).toBe(false);

    await stockEau.enlever({ id_bon: bon.id, quantite: 50, id_user: admin.user.id });
    page = await pageApres(admin.agent, await livrer(reservation));
    await reservation.reload();
    expect(reservation.is_livre).toBe(true);
    // La sortie a été faite par le retrait du bon : « livrée » n'en ajoute pas
    expect(await StockSachetSortie.count()).toBe(0);
  });

  test('la page des livrées affiche le bon retiré', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    const bon = await BonEnlevement.findOne();
    await stockEau.enlever({ id_bon: bon.id, quantite: 200, id_user: admin.user.id });
    await livrer(reservation);
    const page = await admin.agent.get('/reservations/livrees');
    expect(page.text).toContain(stockEau.formaterCode(bon.code));
  });

  test('annulation de la vente : le bon de la réservation est annulé, aucune restitution', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    await admin.agent.post(`/ventes/annuler/${reservation.id_vente}`).type('form').send({ observation: 'erreur' });
    expect(await Vente.count()).toBe(0);
    expect((await BonEnlevement.findOne()).statut).toBe('annule');
    expect(await StockSachetEntree.count()).toBe(0);
  });

  test('annulation refusée si des sachets du bon de la réservation sont déjà retirés', async () => {
    await reserver();
    const reservation = await Reservation.findOne();
    const bon = await BonEnlevement.findOne();
    await stockEau.enlever({ id_bon: bon.id, quantite: 10, id_user: admin.user.id });
    await admin.agent.post(`/ventes/annuler/${reservation.id_vente}`).type('form').send({ observation: 'erreur' });
    expect(await Vente.count()).toBe(1);
  });

  test('réservation créée avant la bascule (sans bon) : « livrée » fait encore la sortie', async () => {
    STOCK.bonsActifs = false;
    await reserver();
    STOCK.bonsActifs = true;
    const reservation = await Reservation.findOne();
    await livrer(reservation);
    await reservation.reload();
    expect(reservation.is_livre).toBe(true);
    expect(await StockSachetSortie.sum('quantite')).toBe(200);
  });
});
