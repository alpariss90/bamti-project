// Rapport journalier d'un utilisateur, fonctionnalité 1 (2026-12-28) : auteur des commandes et des dépenses
// (controllers/commandeController.js, controllers/depenseController.js) — qui crée, modifie, annule une commande ;
// qui crée, modifie, valide une dépense ; l'auteur d'une dépense est reconnu par son identifiant (suit un
// changement de login), les anciennes dépenses (sans identifiant) par le login.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const STOCK = require('../../config/stock');

const { Commande, Depense, TypeDepense, BonEnlevement } = db;

let gestionnaire;
let admin;
let client;
let type;

beforeEach(async () => {
  await viderBase();
  gestionnaire = await connecterWeb('gestionnaire');
  admin = await connecterWeb('admin');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  type = await TypeDepense.create({ libelle: 'Carburant' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const poster = async (qui, url, donnees = {}) => (await pageApres(qui.agent, await qui.agent.post(url).type('form').send(donnees))).text;
const derniere = modele => modele.findOne({ order: [['id', 'DESC']] });

describe('commandes', () => {
  const creer = (qui, extra = {}) => poster(qui, '/commandes/createOrUpdate',
    { id_client: client.id, quantite: 100, prix_unitaire: 350, date_commande: aujourdhui(), ...extra });

  test('création : la personne est notée ; modification : la dernière personne et l\'heure', async () => {
    expect(await creer(gestionnaire)).toContain('Commande créée avec succès.');
    const c = await derniere(Commande);
    expect(c.id_user_creation).toBe(gestionnaire.user.id);
    expect(c.id_user_modification).toBeNull();

    expect(await creer(admin, { id: c.id, quantite: 120 })).toContain('Commande mise à jour avec succès.');
    await c.reload();
    expect(c.quantite).toBe(120);
    expect(c.id_user_creation).toBe(gestionnaire.user.id); // le créateur ne change pas
    expect(c.id_user_modification).toBe(admin.user.id);
    expect(c.date_modification).not.toBeNull();
  });

  test('annulation (commande avec bon) : qui et quand', async () => {
    STOCK.bonsActifs = true;
    await creer(gestionnaire);
    const c = await derniere(Commande);
    expect(await BonEnlevement.count({ where: { origine_type: 'commande', origine_id: c.id } })).toBe(1);

    expect(await poster(gestionnaire, `/commandes/delete/${c.id}`)).toContain('annulée');
    await c.reload();
    expect(c.statut).toBe('annulée');
    expect(c.id_user_annulation).toBe(gestionnaire.user.id);
    expect(c.date_annulation).not.toBeNull();
  });
});

describe('dépenses', () => {
  const creer = (qui, extra = {}) => poster(qui, '/depenses/createOrUpdate',
    { id_type_depense: type.id, date_depense: aujourdhui(), montant_depense: 5000, observation: 'Gasoil', ...extra });

  test('création, modification et validation : les identifiants sont notés (le login reste)', async () => {
    expect(await creer(gestionnaire)).toContain('Dépense ajoutée avec succès.');
    const d = await derniere(Depense);
    expect(d.id_user_creation).toBe(gestionnaire.user.id);
    expect(d.createdBy).toBe(gestionnaire.user.login);

    expect(await creer(gestionnaire, { id: d.id, montant_depense: 6000 })).toContain('Dépense mise à jour avec succès.');
    await d.reload();
    expect(d.id_user_modification).toBe(gestionnaire.user.id);

    expect(await poster(admin, `/depenses/validate/${d.id}`)).toContain('Dépense validée');
    await d.reload();
    expect(d.isValid).toBe(true);
    expect(d.id_user_validation).toBe(admin.user.id);
    expect(d.date_validation).not.toBeNull();
  });

  test('validée une seconde fois : la première validation est gardée', async () => {
    await creer(gestionnaire);
    const d = await derniere(Depense);
    await poster(admin, `/depenses/validate/${d.id}`);
    const premiere = (await d.reload()).date_validation;

    const autreAdmin = await connecterWeb('admin');
    expect(await poster(autreAdmin, `/depenses/validate/${d.id}`)).toContain('Cette dépense est déjà validée.');
    await d.reload();
    expect(d.id_user_validation).toBe(admin.user.id);
    expect(d.date_validation.getTime()).toBe(premiere.getTime());
  });

  test('auteur reconnu par son identifiant, même après un changement de login', async () => {
    await creer(gestionnaire);
    const d = await derniere(Depense);
    await d.update({ createdBy: 'ancien_login' }); // comme si le login avait changé depuis la saisie

    expect(await creer(gestionnaire, { id: d.id, montant_depense: 7000 })).toContain('Dépense mise à jour avec succès.');
    expect((await d.reload()).montant_depense).toBe(7000);
  });

  test('ancienne dépense sans identifiant : reconnue par le login ; un autre gestionnaire est refusé', async () => {
    const d = await Depense.create({
      id_type_depense: type.id, date_depense: aujourdhui(), montant_depense: 1000, observation: 'Ancienne',
      createdBy: gestionnaire.user.login, isValid: false,
    });
    expect((await d.reload()).id_user_creation).toBeNull();
    expect(await creer(gestionnaire, { id: d.id, montant_depense: 1500 })).toContain('Dépense mise à jour avec succès.');

    const autre = await connecterWeb('gestionnaire');
    expect(await creer(autre, { id: d.id, montant_depense: 2000 }))
      .toContain('Vous ne pouvez modifier que les dépenses que vous avez saisies.');
    expect((await d.reload()).montant_depense).toBe(1500);
  });
});
