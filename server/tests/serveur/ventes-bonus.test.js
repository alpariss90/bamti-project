// Bonus clients, fonctionnalité 1 : le bonus sur les ventes (décisions du 2026-12-17, services/bonus.js).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const { lireBonus, bonusMax, bonusPossible } = require('../../services/bonus');
const { ID_CLIENT_ANONYME } = require('../../config/constantes');
const STOCK = require('../../config/stock');

const { Vente, Paiement, BonEnlevement, StockSachetSortie, StockSachetEntree, sequelize } = db;

let admin;
let caissier;
let anonyme;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  // Base vidée : le premier client créé reçoit l'id 1, celui du client « Anonyme » (config/constantes.js)
  anonyme = await creerClient({ nom: 'Anonyme' });
  client = await creerClient();
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const venteAdmin = champs => admin.agent.post('/ventes/createOrUpdate').type('form').send({
  id_client: client.id, type_vente: 'usine', quantite: 150, prix_unitaire: 25,
  type_paiement: 'total', date_vente: aujourdhui(), ...champs,
});

const venteCaissier = champs => caissier.agent.post('/ventes/createOrUpdateCaissier').type('form').send({
  id_client: client.id, type_vente: 'usine', quantite: 150, prix_unitaire: 25, type_paiement: 'total', ...champs,
});

describe('la règle du bonus (services/bonus.js)', () => {
  test('plafond : strictement moins du dixième', () => {
    expect([50, 51, 99, 100, 150, 49].map(bonusMax)).toEqual([4, 5, 9, 9, 14, 4]);
  });

  test('proposé à partir de 50 sachets, jamais pour « Anonyme »', () => {
    expect(bonusPossible(49, 5)).toBe(false);
    expect(bonusPossible(50, 5)).toBe(true);
    expect(bonusPossible(500, ID_CLIENT_ANONYME)).toBe(false);
  });

  test.each([
    [{ quantite: 150, bonus: '6', id_client: 5 }, { bonus: 6 }],
    [{ quantite: 150, bonus: '0', id_client: 5 }, { bonus: 0 }],
    [{ quantite: 40, bonus: '', id_client: 5 }, { bonus: 0 }],
    [{ quantite: 40, bonus: undefined, id_client: 5 }, { bonus: 0 }],
    [{ quantite: 400, bonus: '', id_client: ID_CLIENT_ANONYME }, { bonus: 0 }],
  ])('accepté : %j', (entree, attendu) => {
    expect(lireBonus(entree)).toEqual(attendu);
  });

  test.each([
    [{ quantite: 150, bonus: '', id_client: 5 }, 'obligatoire'],
    [{ quantite: 150, bonus: '15', id_client: 5 }, 'au plus 14 pour 150'],
    [{ quantite: 100, bonus: '10', id_client: 5 }, 'au plus 9 pour 100'],
    [{ quantite: 150, bonus: '-1', id_client: 5 }, 'nombre entier'],
    [{ quantite: 150, bonus: '2.5', id_client: 5 }, 'nombre entier'],
    [{ quantite: 40, bonus: '2', id_client: 5 }, 'en dessous de 50'],
    [{ quantite: 400, bonus: '5', id_client: ID_CLIENT_ANONYME }, 'Anonyme'],
  ])('refusé : %j', (entree, morceau) => {
    expect(lireBonus(entree).erreur).toContain(morceau);
  });
});

describe('vente avec bonus (bons d’enlèvement actifs)', () => {
  beforeEach(() => { STOCK.bonsActifs = true; });

  test('le client paie la quantité ; le bon porte quantité + bonus', async () => {
    await venteAdmin({ bonus: '6' });
    const vente = await Vente.findOne();
    expect(vente).toMatchObject({ quantite: 150, bonus: 6, montant: 3750 });
    expect(await Paiement.sum('montant', { where: { id_vente: vente.id } })).toBe(3750);
    const bon = await BonEnlevement.findOne({ where: { origine_type: 'vente', origine_id: vente.id } });
    expect(bon.quantite_due).toBe(156);
    expect(bon.bonus).toBe(6); // F3 : le bon garde son bonus (suivi F6)
  });

  test('caissier : même règle', async () => {
    await venteCaissier({ bonus: '4' });
    const vente = await Vente.findOne();
    expect(vente).toMatchObject({ quantite: 150, bonus: 4, montant: 3750, user: caissier.user.id });
    expect((await BonEnlevement.findOne()).quantite_due).toBe(154);
  });

  test('bonus 0 : bon de la seule quantité', async () => {
    await venteAdmin({ bonus: '0' });
    expect((await Vente.findOne()).bonus).toBe(0);
    expect((await BonEnlevement.findOne()).quantite_due).toBe(150);
  });

  test('annulation : bonus gardé dans les ventes annulées, bon annulé', async () => {
    await venteAdmin({ bonus: '6' });
    const vente = await Vente.findOne();
    await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'erreur' });
    const [archivee] = await sequelize.query('SELECT quantite, bonus FROM ventes_annuler WHERE id = ?', { replacements: [vente.id], type: sequelize.QueryTypes.SELECT });
    expect(archivee).toEqual({ quantite: 150, bonus: 6 });
    expect((await BonEnlevement.findOne()).statut).toBe('annule');
    const page = await admin.agent.get('/ventes/annulees');
    expect(page.text).toContain('+ 6 bonus');
  });

  test('listes : bonus affiché et transmis au reçu', async () => {
    await venteCaissier({ bonus: '4' });
    const pageCaissier = await caissier.agent.get('/ventes/index/caissier');
    expect(pageCaissier.text).toContain('+ 4 bonus');
    expect(pageCaissier.text).toMatch(/bonus&#34;:4/);
    expect(pageCaissier.text).toMatch(/quantite_due&#34;:154/);
    const pageAdmin = await admin.agent.get('/ventes/index');
    expect(pageAdmin.text).toContain('+ 4 bonus');
  });
});

describe('refus (rien n’est enregistré)', () => {
  test.each([
    ['bonus vide à partir de 50 sachets', { bonus: '' }, 'obligatoire'],
    ['bonus au dixième', { bonus: '15' }, 'au plus 14'],
    ['bonus sous 50 sachets', { quantite: 40, bonus: '2' }, 'en dessous de 50'],
  ])('admin : %s', async (_libelle, champs, message) => {
    const res = await venteAdmin(champs);
    expect((await pageApres(admin.agent, res)).text).toContain(message);
    expect(await Vente.count()).toBe(0);
    expect(await Paiement.count()).toBe(0);
    expect(await StockSachetSortie.count()).toBe(0);
  });

  test('caissier : bonus vide refusé', async () => {
    const res = await venteCaissier({ bonus: '' });
    expect((await pageApres(caissier.agent, res)).text).toContain('obligatoire');
    expect(await Vente.count()).toBe(0);
  });

  test('client « Anonyme » : bonus refusé, vente sans bonus acceptée', async () => {
    expect(anonyme.id).toBe(ID_CLIENT_ANONYME);
    await venteAdmin({ id_client: ID_CLIENT_ANONYME, bonus: '5' });
    expect(await Vente.count()).toBe(0);
    await venteAdmin({ id_client: ID_CLIENT_ANONYME });
    expect((await Vente.findOne()).bonus).toBe(0);
  });
});

describe('avant la bascule (sortie de stock immédiate)', () => {
  test('la sortie compte le bonus ; l’annulation le restitue', async () => {
    await venteAdmin({ bonus: '6' });
    const vente = await Vente.findOne();
    expect(await StockSachetSortie.sum('quantite')).toBe(156);
    await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'erreur' });
    expect(await StockSachetEntree.sum('quantite')).toBe(156);
  });
});

describe('écrans', () => {
  test('formulaires : champ Bonus présent et règle transmise', async () => {
    for (const [agent, url] of [[admin.agent, '/ventes/index'], [caissier.agent, '/ventes/index/caissier']]) {
      const page = await agent.get(url);
      expect(page.status).toBe(200);
      expect(page.text).toContain('id="bonus" name="bonus"');
      expect(page.text).toContain('/js/bonus.js');
      expect(page.text).toMatch(/seuil: 50,\s*anonyme: 1,/);
    }
  });
});
