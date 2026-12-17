// Étape 1 bis, fonctionnalité 4 : le revendeur dans le circuit de caisse (services/caisse.js, config/caisse.js) —
// clôture et remise au gestionnaire ou à l'admin, acceptation, refus puis renvoi, annulation, écart commenté,
// le gestionnaire remet ensuite à l'admin, pages « Recevoir » et « Suivi ». Les règles du caissier ne changent pas.
const { viderBase, connecterWeb, creerUtilisateur, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const caisse = require('../../services/caisse');

const { sequelize, Vente, Paiement, CaisseJournee, CaisseRemise } = db;

let admin;
let gestionnaire;
let revendeur;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  client = await creerClient();
});

afterAll(fermer);

// Versement encaissé par le revendeur aujourd'hui (enregistré à son nom, comme après validation de ses ventes)
async function encaisseParRevendeur(montant) {
  const vente = await Vente.create({
    type_vente: 'livrer', quantite: montant / 25, prix_unitaire: 25, montant, id_client: client.id,
    type_paiement: 'total', date_vente: aujourdhui(), user: revendeur.id,
  });
  return Paiement.create({ id_vente: vente.id, montant, date: aujourdhui(), id_user: revendeur.id });
}

const cloturer = (champs = {}) => sequelize.transaction(t => caisse.cloturer({
  user: revendeur, date: aujourdhui(), idDestinataire: gestionnaire.user.id, montant: '5000', commentaire: '', transaction: t, ...champs,
}));

describe('le revendeur clôture et remet son argent', () => {
  test('il peut clôturer ; il remet au gestionnaire ou à l\'admin, jamais à un caissier ni à un autre revendeur', async () => {
    await creerUtilisateur('caissier');
    await creerUtilisateur('revendeur');
    expect(caisse.peutCloturer('revendeur')).toBe(true);
    const possibles = await caisse.destinatairesPossibles(revendeur);
    expect(possibles.map(u => u.profil).sort()).toEqual(['admin', 'gestionnaire']);
  });

  test('encaissé = ses versements du jour (à son nom)', async () => {
    await encaisseParRevendeur(3000);
    await encaisseParRevendeur(2000);
    expect(await caisse.montantEncaisse(revendeur.id, aujourdhui())).toBe(5000);
  });

  test('clôture : journée chez le revendeur, remise en attente vers le gestionnaire', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    expect(await CaisseJournee.findOne()).toMatchObject({ id_user: revendeur.id, montant_encaisse: 5000, id_detenteur: revendeur.id });
    expect(await CaisseRemise.findOne()).toMatchObject({ id_expediteur: revendeur.id, id_destinataire: gestionnaire.user.id, statut: 'en_attente' });
  });

  test('le gestionnaire accepte (page web) : l\'argent est chez lui', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const remise = await CaisseRemise.findOne();
    await gestionnaire.agent.post(`/caisse/remises/${remise.id}/accepter`).type('form').send({});
    expect((await remise.reload()).statut).toBe('recue');
    expect(await CaisseJournee.findOne()).toMatchObject({ id_detenteur: gestionnaire.user.id, montant_detenu: 5000 });
  });

  test('remise directement à l\'admin', async () => {
    await encaisseParRevendeur(5000);
    await cloturer({ idDestinataire: admin.user.id });
    expect((await CaisseRemise.findOne()).id_destinataire).toBe(admin.user.id);
  });

  test('montant inférieur : commentaire obligatoire ; avec commentaire, l\'écart est gardé', async () => {
    await encaisseParRevendeur(5000);
    await expect(cloturer({ montant: '4500' })).rejects.toThrow(/expliquez l’écart/);
    expect(await CaisseJournee.count()).toBe(0);
    await cloturer({ montant: '4500', commentaire: 'client a payé moins' });
    const remise = await CaisseRemise.findOne({ include: [{ model: db.CaisseRemiseLigne, as: 'lignes' }] });
    expect(remise.lignes[0]).toMatchObject({ montant_attendu: 5000, montant_remis: 4500, commentaire_ecart: 'client a payé moins' });
  });

  test('refus par le gestionnaire, puis renvoi corrigé', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const remise = await CaisseRemise.findOne();
    await gestionnaire.agent.post(`/caisse/remises/${remise.id}/refuser`).type('form').send({ commentaire_refus: 'il manque 500 F' });
    expect((await remise.reload()).statut).toBe('refusee');
    expect((await CaisseJournee.findOne()).id_detenteur).toBe(revendeur.id);

    const journee = await CaisseJournee.findOne();
    await sequelize.transaction(t => caisse.creerRemise({
      expediteur: revendeur, idDestinataire: gestionnaire.user.id,
      lignes: [{ id_journee: journee.id, montant: '4500', commentaire: 'erreur de rendu de monnaie' }], transaction: t,
    }));
    expect(await CaisseRemise.count({ where: { statut: 'en_attente' } })).toBe(1);
  });

  test('le revendeur annule une remise encore en attente', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const remise = await CaisseRemise.findOne();
    await sequelize.transaction(t => caisse.annuler({ user: revendeur, idRemise: remise.id, transaction: t }));
    expect((await remise.reload()).statut).toBe('annulee');
  });

  test('une journée revendeur ne se clôture qu\'une fois', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    await expect(cloturer()).rejects.toThrow(/déjà clôturée/);
  });
});

describe('la suite du circuit', () => {
  test('le gestionnaire remet ensuite l\'argent du revendeur à l\'admin', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const remise = await CaisseRemise.findOne();
    await gestionnaire.agent.post(`/caisse/remises/${remise.id}/accepter`).type('form').send({});
    const journee = await CaisseJournee.findOne();
    await sequelize.transaction(t => caisse.creerRemise({
      expediteur: gestionnaire.user, idDestinataire: admin.user.id,
      lignes: [{ id_journee: journee.id, montant: '5000' }], transaction: t,
    }));
    const versAdmin = await CaisseRemise.findOne({ where: { id_destinataire: admin.user.id } });
    await admin.agent.post(`/caisse/remises/${versAdmin.id}/accepter`).type('form').send({});
    expect((await journee.reload()).id_detenteur).toBe(admin.user.id);
  });
});

describe('pages web', () => {
  test('« Recevoir » : la remise du revendeur est signalée « Revendeur »', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const html = (await gestionnaire.agent.get('/caisse/recevoir')).text;
    expect(html).toContain('Ali Moussa');
    expect(html).toContain('data-test="badge-revendeur"');
    expect(html).toContain('Encaisseur');
  });

  test('« Suivi » : filtre « Encaisseur » avec les revendeurs, journée du revendeur listée', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const html = (await admin.agent.get('/caisse/suivi')).text;
    expect(html).toContain('Encaisseur');
    expect(html).toContain('Ali Moussa (revendeur)');
    const filtre = (await admin.agent.get('/caisse/suivi').query({ caissier: revendeur.id })).text;
    expect(filtre).toMatch(/Ali Moussa/);
  });

  test('le gestionnaire voit dans le suivi la journée du revendeur passée par lui', async () => {
    await encaisseParRevendeur(5000);
    await cloturer();
    const html = (await pageApres(gestionnaire.agent, await gestionnaire.agent.get('/caisse/suivi'))).text;
    expect(html).toMatch(/Ali Moussa/);
  });
});
