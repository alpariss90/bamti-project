// Étape 4, fonctionnalité 7 : chargement de la carte client — vente « carte » payée en totalité + paiement (caisse de
// celui qui encaisse) + crédit en sachets ; pas de bon, pas de sortie de stock ; reçu imprimé (ancien → nouveau solde),
// réimpression ; prix prérempli ; refus (Anonyme, quantité, prix, journée clôturée) ; ventes : libellé, pas
// d'annulation ni de vente « carte » depuis la page des ventes ; droits (caissier, gestionnaire, admin).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');

const { Vente, Paiement, CarteMouvement, BonEnlevement, StockSachetSortie, CaisseJournee } = db;

let admin;
let caissier;
let client;
let carte;
let carteAnonyme;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  const anonyme = await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  [carteAnonyme, carte] = (await cartes.cartesAImprimer({ type: 'client', ids: [anonyme.id, client.id], idUser: admin.user.id })).map(x => x.carte);
});

afterAll(fermer);

const charger = (agent, quantite, prix_unitaire, numero = carte.numero) =>
  agent.post('/caisse-cartes/charger').type('form').send({ numero, quantite, prix_unitaire });
const fiche = (agent, numero = carte.numero) => agent.get(`/caisse-cartes/lire?numero=${numero}`);
const texte = async (agent, res) => (await pageApres(agent, res)).text;

describe('charger une carte', () => {
  test('vente « carte » payée + paiement du caissier + crédit ; ni bon ni sortie de stock ; reçu imprimé', async () => {
    const res = await charger(caissier.agent, 200, 50);
    const mouvement = await CarteMouvement.findOne({ where: { type: 'chargement' } });
    expect(res.headers.location).toBe(`/caisse-cartes/recu/${mouvement.id}?imprimer=1`);
    const vente = await Vente.findOne();
    expect(vente).toMatchObject({
      type_vente: 'carte', quantite: 200, prix_unitaire: 50, montant: 10000, type_paiement: 'total',
      id_client: client.id, user: caissier.user.id, date_vente: aujourdhui(),
    });
    expect(await Paiement.findOne()).toMatchObject({ montant: 10000, id_vente: vente.id, id_user: caissier.user.id, date: aujourdhui() });
    expect(mouvement).toMatchObject({ quantite: 200, effet_solde: 200, id_vente: vente.id, id_user: caissier.user.id });
    expect((await carte.reload()).solde_sachets).toBe(200);
    expect(await BonEnlevement.count()).toBe(0);
    expect(await StockSachetSortie.count()).toBe(0);

    const recu = (await caissier.agent.get(res.headers.location)).text;
    expect(recu).toContain(`data-recu-chargement="${mouvement.id}"`);
    expect(recu).toContain('Boutique Ali');
    expect(recu).toContain('data-quantite="200"');
    expect(recu).toContain('data-montant="10000"');
    expect(recu).toContain('data-ancien="0"');
    expect(recu).toContain('data-nouveau="200"');
    expect(recu).not.toContain('<svg');
  });

  test('second chargement : ancien → nouveau solde ; prix prérempli ; réimprimer le premier reçu', async () => {
    await charger(caissier.agent, 200, 50);
    let html = (await fiche(caissier.agent)).text;
    expect(html).toContain('id="formCharger"');
    expect(html).toMatch(/id="chargerPrix"[^>]*value="50"/);
    await charger(caissier.agent, 100, 45);
    const [premier, second] = await CarteMouvement.findAll({ where: { type: 'chargement' }, order: [['id', 'ASC']] });
    const recu2 = (await caissier.agent.get(`/caisse-cartes/recu/${second.id}`)).text;
    expect(recu2).toContain('data-ancien="200"');
    expect(recu2).toContain('data-nouveau="300"');
    const recu1 = (await caissier.agent.get(`/caisse-cartes/recu/${premier.id}`)).text;
    expect(recu1).toContain('data-nouveau="200"');
    html = (await fiche(caissier.agent)).text;
    expect(html).toContain('data-solde="300"');
    expect(html).toContain(`data-recu="${premier.id}"`);
    expect(html).toMatch(/id="chargerPrix"[^>]*value="45"/);
  });

  test('refus : quantité, prix, carte d’Anonyme (pas de formulaire) ; rien n’est créé', async () => {
    expect(await texte(caissier.agent, await charger(caissier.agent, 0, 50))).toContain('nombre entier de sachets');
    expect(await texte(caissier.agent, await charger(caissier.agent, 2.5, 50))).toContain('nombre entier de sachets');
    expect(await texte(caissier.agent, await charger(caissier.agent, 10, ''))).toContain('prix du sachet');
    expect(await texte(caissier.agent, await charger(caissier.agent, 10, 50, carteAnonyme.numero))).toContain('« Anonyme » ne peut pas être chargée');
    const html = (await fiche(caissier.agent, carteAnonyme.numero)).text;
    expect(html).toContain('data-anonyme="1"');
    expect(html).not.toContain('id="formCharger"');
    expect(await Vente.count()).toBe(0);
    expect(await Paiement.count()).toBe(0);
    expect(await CarteMouvement.count()).toBe(0);
  });

  test('journée du caissier déjà clôturée : refusé', async () => {
    await CaisseJournee.create({ id_user: caissier.user.id, date: aujourdhui(), montant_encaisse: 0, id_detenteur: caissier.user.id, montant_detenu: 0 });
    expect(await texte(caissier.agent, await charger(caissier.agent, 10, 50))).toContain('déjà clôturée');
    expect(await Vente.count()).toBe(0);
  });

  test('carte désactivée (remplacée) : refusé', async () => {
    await carte.update({ actif: false });
    expect(await texte(caissier.agent, await charger(caissier.agent, 10, 50))).toContain('désactivée');
    expect(await Vente.count()).toBe(0);
  });
});

describe('page des ventes', () => {
  test('libellé « Chargement carte », pas de bouton Annuler, annulation refusée ; pas de vente « carte » par le formulaire', async () => {
    await charger(caissier.agent, 20, 50);
    const vente = await Vente.findOne();
    const html = (await admin.agent.get('/ventes/index')).text;
    expect(html).toContain('data-chargement-carte="1"');
    expect(html).not.toContain(`data-id="${vente.id}"`);
    const page = await texte(admin.agent, await admin.agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'x' }));
    expect(page).toContain('chargement de carte client');
    expect(await Vente.count()).toBe(1);
    expect((await carte.reload()).solde_sachets).toBe(20);

    await admin.agent.post('/ventes/createOrUpdate').type('form').send({
      type_vente: 'carte', quantite: 5, prix_unitaire: 50, type_paiement: 'total', date_vente: aujourdhui(), montant_paye: 250, id_client: client.id,
    });
    expect(await Vente.count()).toBe(1);
  });
});

describe('droits', () => {
  test('caissier, gestionnaire, admin chargent ; magasinier refusé ; soldes cohérents', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    await charger(gestionnaire.agent, 5, 50);
    await charger(admin.agent, 5, 50);
    expect(await Vente.count()).toBe(2);
    const magasinier = await connecterWeb('magasinier');
    expect((await charger(magasinier.agent, 5, 50)).headers.location).toBe('/dashboard/index');
    expect(await Vente.count()).toBe(2);
    expect((await comptes.verifierSoldes()).length).toBe(0);
  });
});
