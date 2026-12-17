// Étape 4, fonctionnalité 10 : mise en déploiement des cartes — dotation et retrait bloqués tant que les bons
// d'enlèvement ne sont pas activés (chargement, lecture, relevé restent possibles) ; script de contrôle en lecture
// seule (soldes, membres sans carte ou sans plafond, solde sur une carte remplacée, bons en attente) ; fiche caisse.
const fs = require('fs');
const path = require('path');
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const STOCK = require('../../config/stock');
const { controlerCartes, rapport } = require('../../scripts/controleCartes');

const { MembreFamille, BonEnlevement, Vente, CarteMouvement, Carte, StockSachetEntree } = db;

const bonsActifsAvant = STOCK.bonsActifs;
let admin;
let caissier;
let membre;
let carteFamille;
let carteClient;
let client;

beforeEach(async () => {
  STOCK.bonsActifs = true;
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' });
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  carteClient = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.user.id }))[0].carte;
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true, plafond_jour: 20 });
  carteFamille = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.user.id }))[0].carte;
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const post = (url, champs) => caissier.agent.post(url).type('form').send(champs);
const texte = async res => (await pageApres(caissier.agent, res)).text;

describe('bons d’enlèvement non activés', () => {
  test('dotation et retrait refusés (message, pas de formulaire) ; chargement, lecture et relevé possibles', async () => {
    await post('/caisse-cartes/charger', { numero: carteClient.numero, quantite: 50, prix_unitaire: 50, bonus: 0 });
    STOCK.bonsActifs = false;

    let html = (await caissier.agent.get(`/caisse-cartes/lire?numero=${carteFamille.numero}`)).text;
    expect(html).toContain('data-bons-inactifs="1"');
    expect(html).not.toContain('id="formDoter"');
    expect(await texte(await post('/caisse-cartes/doter', { numero: carteFamille.numero, quantite: 5 }))).toContain('pas encore activés');

    html = (await caissier.agent.get(`/caisse-cartes/lire?numero=${carteClient.numero}`)).text;
    expect(html).toContain('data-bons-inactifs="1"');
    expect(html).not.toContain('id="formRetirer"');
    expect(html).toContain('id="formCharger"');
    expect(await texte(await post('/caisse-cartes/retirer', { numero: carteClient.numero, quantite: 5 }))).toContain('pas encore activés');
    expect(await BonEnlevement.count()).toBe(0);

    await post('/caisse-cartes/charger', { numero: carteClient.numero, quantite: 10, prix_unitaire: 50 });
    expect(await Vente.count()).toBe(2);
    expect((await carteClient.reload()).solde_sachets).toBe(60);
    expect((await caissier.agent.get(`/caisse-cartes/releve/${client.id}`)).text).toContain('data-solde-fin="60"');
  });
});

describe('script de contrôle (lecture seule)', () => {
  test('tout en ordre, puis chaque problème signalé ; n’écrit rien', async () => {
    let r = await controlerCartes();
    expect(rapport(r).aProbleme).toBe(false);
    expect(rapport(r).texte).toContain('Tout est en ordre.');

    // Bon de carte en attente : signalé mais normal
    await post('/caisse-cartes/doter', { numero: carteFamille.numero, quantite: 5 });
    r = await controlerCartes();
    expect(r.bonsEnAttente).toHaveLength(1);
    expect(r.bonsEnAttente[0]).toMatchObject({ origine: 'famille', reste: 5 });
    expect(rapport(r).aProbleme).toBe(false);

    // Problèmes : membre sans carte, membre sans plafond, solde faux, solde sur une carte désactivée, bons coupés
    await MembreFamille.create({ nom: 'Issa', prenom: 'Moussa', actif: true, plafond_jour: 10 });
    await membre.update({ plafond_jour: null });
    const autre = await creerClient({ nom: 'Kiosque', prenom: 'Zara' });
    const carteAutre = (await cartes.cartesAImprimer({ type: 'client', ids: [autre.id], idUser: admin.user.id }))[0].carte;
    await carteClient.update({ solde_sachets: 7 }); // sans ligne au relevé
    await carteAutre.update({ actif: false });
    await Carte.update({ solde_sachets: 3 }, { where: { id: carteAutre.id } });
    STOCK.bonsActifs = false;

    const nbMouvements = await CarteMouvement.count();
    r = await controlerCartes();
    expect(r.membresSansCarte).toEqual(['Issa Moussa']);
    expect(r.membresSansPlafond).toEqual(['Issa Awa']);
    expect(r.soldesFaux.map(c => c.numero).sort()).toEqual([carteAutre.numero, carteClient.numero].sort());
    expect(r.soldesPerdus).toEqual([{ numero: carteAutre.numero, solde_sachets: 3 }]);
    const { texte: t, aProbleme } = rapport(r);
    expect(aProbleme).toBe(true);
    expect(t).toContain('NON activés');
    expect(t).toContain('SANS PLAFOND');
    expect(await CarteMouvement.count()).toBe(nbMouvements);
  });
});

describe('fiche de la caisse', () => {
  test('fiche-cartes.html : famille, client, refus et carte perdue', () => {
    const fiche = fs.readFileSync(path.join(__dirname, '..', '..', 'fiche-cartes.html'), 'utf8');
    for (const mot of ['Lire une carte', 'famille', 'Charger', 'Retirer', 'Anonyme', 'Relevé', 'perdue']) expect(fiche).toContain(mot);
  });
});
