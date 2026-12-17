// Étape 3, fonctionnalité 7 : suivi des tournées sur le web — liste (filtres, totaux, en retard toujours visible),
// pastille du menu, détail (qui et quand, état des commandes, commandes livrées à valider, réimprimer), départ et
// retour en secours (usine, gestionnaire ; mêmes règles), droits (admin en consultation, caissier sans accès).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer, creerTourneeSansBonus } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const STOCK = require('../../config/stock');
const { calculerCompteurs, construireMenu } = require('../../utils/menu');

const { Commande, Tournee, MouvementStock, StockSachetEntree } = db;

let admin;
let gestionnaire;
let usine;
let caissier;
let cAli;
let cHalima;
let tournee;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' });
  const ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  cAli = await Commande.create({ id_client: ali.id, quantite: 100, prix_unitaire: 350 });
  cHalima = await Commande.create({ id_client: ali.id, quantite: 60, prix_unitaire: 350 });
  const bA = await stockEau.creerBon({ origine_type: 'commande', origine_id: cAli.id, beneficiaire: 'Boutique Ali', quantite: 100, id_user: admin.user.id });
  const bH = await stockEau.creerBon({ origine_type: 'commande', origine_id: cHalima.id, beneficiaire: 'Maison Halima', quantite: 60, id_user: admin.user.id });
  tournee = await creerTourneeSansBonus({ type: 'commande', ids_bons: [bA.id, bH.id], livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE', id_user: admin.user.id });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
const ligne = (t, nom) => t.lignes.find(l => l.bon.beneficiaire === nom).id;

describe('liste des tournées', () => {
  test('ligne par feuille, totaux, filtres ; en retard toujours visible, même hors période', async () => {
    let html = (await admin.agent.get('/tournees/index')).text;
    expect(html).toContain(`data-tournee="${tournee.code}"`);
    expect(html).toContain('Issa Moussa');
    expect(html).toContain('AB 1234 NE');
    expect(html).toMatch(/Total \(1 tournée\)/);

    expect((await admin.agent.get('/tournees/index?type=reservation')).text).not.toContain(`data-tournee="${tournee.code}"`);

    await tournees.depart({ id_tournee: tournee.id, id_user: usine.user.id });
    await (await Tournee.findByPk(tournee.id)).update({ date_tournee: ajouterJours(aujourdhui(), -20) });
    html = (await admin.agent.get('/tournees/index')).text; // période par défaut : 7 jours
    expect(html).toContain(`data-tournee="${tournee.code}"`);
    expect(html).toContain('data-retard="1"');
  });

  test('pastille du menu : tournées parties un jour d’avant et pas rentrées ; lien dans le menu Stock', async () => {
    expect((await calculerCompteurs('admin')).tourneesEnRetard).toBe(0);
    await tournees.depart({ id_tournee: tournee.id, id_user: usine.user.id });
    await (await Tournee.findByPk(tournee.id)).update({ date_tournee: ajouterJours(aujourdhui(), -1) });
    const compteurs = await calculerCompteurs('usine');
    expect(compteurs.tourneesEnRetard).toBe(1);
    expect(JSON.stringify(construireMenu({ profil: 'usine', chemin: '/dashboard/index', compteurs }))).toContain('/tournees/index');
    expect((await calculerCompteurs('caissier')).tourneesEnRetard).toBeUndefined();
  });
});

describe('détail d’une tournée', () => {
  test('qui et quand, lignes, état des commandes ; commandes livrées à valider après le retour', async () => {
    await tournees.depart({ id_tournee: tournee.id, id_user: usine.user.id });
    await tournees.retour({ id_tournee: tournee.id, ramenes: { [ligne(tournee, 'Boutique Ali')]: 0, [ligne(tournee, 'Maison Halima')]: 60 }, id_user: usine.user.id, commentaire: 'Halima fermée' });
    const html = (await admin.agent.get(`/tournees/${tournee.id}`)).text;
    expect(html).toContain('data-statut="rentree"');
    expect(html).toContain(usine.user.nom);
    expect(html).toContain('Halima fermée');
    expect(html).toContain('data-a-valider="1"');
    expect(html).toContain('À valider'); // Ali : 100 livrés
    expect(html).toContain('Reste 60 à livrer'); // Halima : rien livré
    expect(html).toContain(`/tournees/${tournee.id}/feuille`);
    // Réimprimer : accessible à l'usine (même QR)
    expect((await usine.agent.get(`/tournees/${tournee.id}/feuille`)).text).toContain(`data-tournee="${tournee.code}"`);
  });

  test('admin : consultation, sans formulaire de secours', async () => {
    const html = (await admin.agent.get(`/tournees/${tournee.id}`)).text;
    expect(html).not.toContain('name="quantites[');
    const refus = await admin.agent.post(`/tournees/${tournee.id}/depart`).type('form').send({});
    expect(refus.headers.location).toBe('/');
  });
});

describe('départ et retour en secours (web)', () => {
  test('usine : départ avec une ligne laissée (commande : entière ou 0), puis retour ; source « web », auteur gardé', async () => {
    let html = (await usine.agent.get(`/tournees/${tournee.id}`)).text;
    expect(html).toContain(`name="quantites[l${ligne(tournee, 'Maison Halima')}]"`);
    let page = await texte(usine.agent, await usine.agent.post(`/tournees/${tournee.id}/depart`).type('form')
      .send({ [`quantites[l${ligne(tournee, 'Boutique Ali')}]`]: 100, [`quantites[l${ligne(tournee, 'Maison Halima')}]`]: 40 }));
    expect(page).toContain('chargez toute la ligne (60 sachets) ou 0');
    page = await texte(usine.agent, await usine.agent.post(`/tournees/${tournee.id}/depart`).type('form')
      .send({ [`quantites[l${ligne(tournee, 'Boutique Ali')}]`]: 100, [`quantites[l${ligne(tournee, 'Maison Halima')}]`]: 0 }));
    expect(page).toContain('Départ enregistré (web) : 100 sachets chargés.');
    const m = await MouvementStock.findOne({ where: { id_tournee: tournee.id } });
    expect(m).toMatchObject({ source: 'web', id_user: usine.user.id });

    html = (await usine.agent.get(`/tournees/${tournee.id}`)).text;
    expect(html).toContain(`name="ramenes[l${ligne(tournee, 'Boutique Ali')}]"`);
    page = await texte(usine.agent, await usine.agent.post(`/tournees/${tournee.id}/retour`).type('form')
      .send({ [`ramenes[l${ligne(tournee, 'Boutique Ali')}]`]: '' }));
    expect(page).toContain('indiquez ce qui revient');
    page = await texte(usine.agent, await usine.agent.post(`/tournees/${tournee.id}/retour`).type('form')
      .send({ [`ramenes[l${ligne(tournee, 'Boutique Ali')}]`]: 10, commentaire: 'secours' }));
    expect(page).toContain('pas de retour partiel pour une commande');
    page = await texte(usine.agent, await usine.agent.post(`/tournees/${tournee.id}/retour`).type('form')
      .send({ [`ramenes[l${ligne(tournee, 'Boutique Ali')}]`]: 100, commentaire: 'secours' }));
    expect(page).toContain('Retour enregistré (web) : 0 sachets livrés, 100 remis en stock.');
    expect((await Tournee.findByPk(tournee.id)).statut).toBe('rentree');
  });

  test('gestionnaire : secours possible ; quantité autre que la ligne entière refusée avec le message', async () => {
    const page = await texte(gestionnaire.agent, await gestionnaire.agent.post(`/tournees/${tournee.id}/depart`).type('form')
      .send({ [`quantites[l${ligne(tournee, 'Boutique Ali')}]`]: 101 }));
    expect(page).toContain('chargez toute la ligne (100 sachets) ou 0');
    expect((await Tournee.findByPk(tournee.id)).statut).toBe('preparee');
  });
});

describe('droits', () => {
  test('caissier : pas d’accès au suivi', async () => {
    expect((await caissier.agent.get('/tournees/index')).headers.location).toBe('/');
  });
});
