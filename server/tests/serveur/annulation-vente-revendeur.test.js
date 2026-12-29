// Gain du revendeur, fonctionnalité 1 (décision du 2026-12-29) : une vente d'un revendeur ne s'annule jamais
// sur le web (ses sachets sont partis avec lui ; l'annulation remettait des sachets fictifs en stock,
// effaçait son argent sur une journée clôturée et laissait la vente dans son gain).
// controllers/venteController.js (ventesDeRevendeur, annuler), views/ventes/index.ejs.
const { viderBase, connecterWeb, creerClient, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Revendeur, VenteTmp, PaiementTmp, ClientTmp, StockSachetEntree, Vente, Paiement, sequelize } = db;

const jour = aujourdhui();
const MESSAGE = 'Vente d’un revendeur : les sachets sont déjà partis avec lui, cette vente ne peut pas être annulée.';

let admin;
let gest;
let usine;
let revendeur;
let client;

const annuler = id => admin.agent.post(`/ventes/annuler/${id}`).type('form').send({ observation: 'essai' });
const nbAnnulees = async () => (await sequelize.query('SELECT COUNT(*) AS n FROM ventes_annuler', { type: sequelize.QueryTypes.SELECT }))[0].n;

// Journée complète : chargement de 100, vente échelonnée de 20 (1 000 F versés) et « Pas payé » de 30, clôture
async function journeeCloturee() {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 100 });
  await jr.valider({ id_chargement: chargement.id, quantite: 100, bonus: 0, id_user: gest.user.id });
  await jr.charger({ id_chargement: chargement.id, id_user: usine.user.id });
  const v1 = await VenteTmp.create({ type_vente: 'livrer', quantite: 20, type_paiement: 'echellonner', montant: 7000, prix_unitaire: 350,
    date_vente: jour, id_client: client.id, user: revendeur.id });
  await PaiementTmp.create({ id_vente: v1.id, montant: 1000, date: jour });
  await VenteTmp.create({ type_vente: 'livrer', quantite: 30, type_paiement: 'echellonner', montant: 10500, prix_unitaire: 350,
    date_vente: jour, id_client: client.id, user: revendeur.id });
  await jr.cloturer({ id_revendeur: revendeur.id, date: jour, id_destinataire: gest.user.id, montant: 1000 });
}

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gest = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  await Revendeur.create({ nom: 'Moussa', prenom: 'Ali', id_user: revendeur.id, gain_par_sachet: 5 });
  await creerClient({ nom: 'Anonyme', prenom: '' });
  client = await creerClient({ nom: 'Boutique', prenom: 'Awa' });
  await ClientTmp.create({ id: client.id, nom: 'Boutique', prenom: 'Awa' });
  await StockSachetEntree.create({ quantite: 5000, date_production: jour, observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

describe('annulation d\'une vente de revendeur', () => {
  test('refusée après la clôture : stock, ventes, versements et dette du client intacts', async () => {
    await journeeCloturee();
    const stockAvant = (await stockEau.calculerStocks()).physique;
    const ventes = await Vente.findAll({ order: [['id', 'ASC']] });
    expect(ventes).toHaveLength(2);

    for (const v of ventes) {
      const page = await pageApres(admin.agent, await annuler(v.id));
      expect(page.text).toContain(MESSAGE);
    }

    expect(await Vente.count()).toBe(2);
    expect(await Paiement.sum('montant')).toBe(1000);
    expect(await nbAnnulees()).toBe(0);
    expect((await stockEau.calculerStocks()).physique).toBe(stockAvant);
    expect(await StockSachetEntree.count()).toBe(1); // seulement la production du test
    const redevables = await admin.agent.get('/ventes/redevable');
    expect(redevables.text).toContain('Boutique');
  });

  test('refusée aussi pour une vente enregistrée au nom d\'un compte revendeur sans copie du téléphone', async () => {
    const vente = await Vente.create({ type_vente: 'livrer', quantite: 10, type_paiement: 'total', montant: 3500, prix_unitaire: 350,
      date_vente: jour, id_client: client.id, user: revendeur.id });
    const page = await pageApres(admin.agent, await annuler(vente.id));
    expect(page.text).toContain(MESSAGE);
    expect(await Vente.count()).toBe(1);
  });

  test('liste des ventes : pas de bouton « Annuler » sur une vente de revendeur, badge « Revendeur »', async () => {
    await journeeCloturee();
    await admin.agent.post('/ventes/createOrUpdate').type('form').send({
      id_client: client.id, type_vente: 'usine', quantite: 10, bonus: 0, prix_unitaire: 25, type_paiement: 'total', date_vente: jour,
    });
    const venteCaisse = await Vente.findOne({ where: { user: admin.user.id } });
    const ventesRev = await Vente.findAll({ where: { user: revendeur.id } });

    const html = (await admin.agent.get('/ventes/index')).text;
    expect(html).toContain(`data-id="${venteCaisse.id}"`);
    for (const v of ventesRev) expect(html).not.toContain(`data-id="${v.id}"`);
    expect((html.match(/title="Vente d’un revendeur : elle ne peut pas être annulée/g) || []).length).toBe(2);
  });

  test('une vente de la caisse s\'annule toujours', async () => {
    await admin.agent.post('/ventes/createOrUpdate').type('form').send({
      id_client: client.id, type_vente: 'usine', quantite: 10, bonus: 0, prix_unitaire: 25, type_paiement: 'total', date_vente: jour,
    });
    const vente = await Vente.findOne();
    const page = await pageApres(admin.agent, await annuler(vente.id));
    expect(page.text).not.toContain(MESSAGE);
    expect(await Vente.count()).toBe(0);
    expect(await nbAnnulees()).toBe(1);
  });
});
