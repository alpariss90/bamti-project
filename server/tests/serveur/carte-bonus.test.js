// Bonus clients, fonctionnalité 2 : le bonus au chargement de la carte client (décisions du 2026-12-17).
// Le client paie la quantité, la carte reçoit quantité + bonus ; annulation : la carte perd le tout.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const cartes = require('../../services/cartes');

const { Vente, Paiement, CarteMouvement, sequelize } = db;

let admin;
let caissier;
let client;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  [carte] = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.user.id })).map(x => x.carte);
});

afterAll(fermer);

const charger = (champs, agent = caissier.agent) =>
  agent.post('/caisse-cartes/charger').type('form').send({ numero: carte.numero, quantite: 100, prix_unitaire: 50, ...champs });

describe('chargement avec bonus', () => {
  test('le client paie 100, la carte reçoit 104 ; reçu avec le bonus', async () => {
    const res = await charger({ bonus: '4' });
    const vente = await Vente.findOne();
    expect(vente).toMatchObject({ type_vente: 'carte', quantite: 100, bonus: 4, montant: 5000 });
    expect(await Paiement.sum('montant')).toBe(5000);
    const mouvement = await CarteMouvement.findOne({ where: { type: 'chargement' } });
    expect(mouvement).toMatchObject({ quantite: 104, effet_solde: 104, id_vente: vente.id });
    expect((await carte.reload()).solde_sachets).toBe(104);

    const recu = (await caissier.agent.get(res.headers.location)).text;
    expect(recu).toContain('data-bonus="4"');
    expect(recu).toContain('data-quantite="104"');
    expect(recu).toContain('data-montant="5000"');
    expect(recu).toContain('data-nouveau="104"');
  });

  test('bonus 0 : la carte reçoit la quantité seule, reçu sans ligne de bonus', async () => {
    const res = await charger({ bonus: '0' });
    expect((await carte.reload()).solde_sachets).toBe(100);
    expect((await caissier.agent.get(res.headers.location)).text).not.toContain('data-bonus');
  });

  test('moins de 50 sachets : pas de champ obligatoire', async () => {
    await charger({ quantite: 20 });
    expect((await carte.reload()).solde_sachets).toBe(20);
    expect((await Vente.findOne()).bonus).toBe(0);
  });

  test('relevé : le chargement indique son bonus', async () => {
    await charger({ bonus: '4' });
    const page = await caissier.agent.get(`/caisse-cartes/releve/${client.id}`);
    expect(page.text).toContain('dont 4 sachets de bonus');
  });

  test('annulation (admin) : la carte perd 104, le bonus est gardé dans les ventes annulées', async () => {
    await charger({ bonus: '4' });
    const mouvement = await CarteMouvement.findOne({ where: { type: 'chargement' } });
    const vente = await Vente.findOne();
    await admin.agent.post(`/caisse-cartes/chargement/${mouvement.id}/annuler`).type('form').send({ motif: 'erreur' });
    expect((await carte.reload()).solde_sachets).toBe(0);
    const [archivee] = await sequelize.query('SELECT quantite, bonus FROM ventes_annuler WHERE id = ?', { replacements: [vente.id], type: sequelize.QueryTypes.SELECT });
    expect(archivee).toEqual({ quantite: 100, bonus: 4 });
  });
});

describe('refus (rien n’est enregistré)', () => {
  test.each([
    ['bonus vide à partir de 50 sachets', { bonus: '' }, 'obligatoire'],
    ['bonus au dixième', { bonus: '10' }, 'au plus 9 pour 100'],
    ['bonus sous 50 sachets', { quantite: 20, bonus: '1' }, 'en dessous de 50'],
  ])('%s', async (_libelle, champs, message) => {
    const res = await charger(champs);
    expect((await pageApres(caissier.agent, res)).text).toContain(message);
    expect(await Vente.count()).toBe(0);
    expect(await Paiement.count()).toBe(0);
    expect(await CarteMouvement.count()).toBe(0);
    expect((await carte.reload()).solde_sachets).toBe(0);
  });
});

describe('écran « Lire une carte »', () => {
  test('champ Bonus et script présents', async () => {
    const page = await caissier.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`);
    expect(page.text).toContain('id="chargerBonus"');
    expect(page.text).toContain('/js/bonus.js');
    expect(page.text).toMatch(/seuil: 50,/);
  });
});
