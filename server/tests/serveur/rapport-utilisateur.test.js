// Rapport journalier d'un utilisateur, fonctionnalité 2 (2026-12-28) : page de choix (date + personne), rapport du
// caissier (services/rapportUtilisateur.js, controllers/rapportUtilisateurController.js) — admin seulement.
const { viderBase, connecterWeb, creerClient, creerUtilisateur, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const caisseService = require('../../services/caisse');
const rapportUtilisateur = require('../../services/rapportUtilisateur');

const { Vente, Paiement, Ticket, Carte, CarteMouvement, Reservation, User, sequelize } = db;

const jour = aujourdhui();
const hier = ajouterJours(jour, -1);

let admin;
let caissier;   // { agent, user } : sa connexion web est notée dans user_logs
let client;

beforeAll(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier', { nom: 'Awa Caisse' });
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
});

afterAll(fermer);

const vente = (extra = {}) => Vente.create({
  type_vente: 'usine', quantite: 100, bonus: 0, prix_unitaire: 350, montant: 35000, type_paiement: 'total',
  date_vente: jour, id_client: client.id, user: caissier.user.id, bonus_origine: 'vente', ...extra,
});
const payer = (v, montant, extra = {}) => Paiement.create({ id_vente: v.id, montant, date: jour, id_user: caissier.user.id, ...extra });

describe('accès', () => {
  test('admin seulement ; lien dans le menu de l’admin', async () => {
    const page = await admin.agent.get('/rapport-utilisateur/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Rapport journalier d’un utilisateur');
    expect(page.text).toContain('href="/rapport-utilisateur/index"');

    for (const profil of ['gestionnaire', 'caissier']) {
      const { agent } = await connecterWeb(profil);
      const res = await agent.get('/rapport-utilisateur/index');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/');
      const voir = await agent.get(`/rapport-utilisateur/voir?date=${jour}&user=${caissier.user.id}`);
      expect(voir.headers.location).toBe('/');
    }
  });

  test('la liste propose caissiers et gestionnaires (désactivés signalés), pas l’admin ni l’usine', async () => {
    const parti = await creerUtilisateur('caissier', { nom: 'Ancien Caissier', isActive: false });
    const gest = await creerUtilisateur('gestionnaire', { nom: 'Gest Avec Rapport' });
    const usine = await creerUtilisateur('usine', { nom: 'Usine Sans Rapport' });
    const page = (await admin.agent.get('/rapport-utilisateur/index')).text;
    expect(page).toContain('Awa Caisse (Caissier)');
    expect(page).toMatch(/Ancien Caissier \(Caissier\)\s*— désactivé/);
    expect(page).toContain('Gest Avec Rapport (Gestionnaire)');
    expect(page).not.toContain('Usine Sans Rapport');
    expect(page).not.toContain(`${admin.user.nom} (`);
    await parti.destroy();
    await gest.destroy();
    await usine.destroy();
  });
});

describe('choix incorrects', () => {
  const voir = q => admin.agent.get(`/rapport-utilisateur/voir?${q}`);
  const message = async res => (await admin.agent.get(res.headers.location)).text;

  test('date manquante, date future, personne manquante, personne sans rapport', async () => {
    expect(await message(await voir(`user=${caissier.user.id}`))).toContain('Choisissez une date.');
    expect(await message(await voir(`date=${ajouterJours(jour, 1)}&user=${caissier.user.id}`))).toContain('dans le futur');
    expect(await message(await voir(`date=${jour}`))).toContain('Choisissez une personne.');
    expect(await message(await voir(`date=${jour}&user=${admin.user.id}`))).toContain('n’a pas de rapport journalier');
  });
});

describe('rapport du caissier', () => {
  let rapport;

  beforeAll(async () => {
    // Ventes du jour : payée en entier, échelonnée (payée en partie), avec bonus
    const v1 = await vente();
    await payer(v1, 35000);
    const v2 = await vente({ quantite: 200, montant: 70000, type_paiement: 'echellonner', bonus: 8 });
    await payer(v2, 20000);
    // Pas dans le rapport : vente d'un autre jour, vente d'une autre personne
    await vente({ date_vente: hier });
    const autre = await creerUtilisateur('caissier');
    await vente({ user: autre.id, montant: 99999 });
    // Ancienne dette encaissée aujourd'hui (vente d'hier)
    const vieille = await vente({ date_vente: hier, montant: 10000, quantite: 30, prix_unitaire: 333, type_paiement: 'echellonner' });
    await payer(vieille, 4000);

    // Vente annulée par le caissier aujourd'hui (ventes_annuler.user = qui a annulé)
    await sequelize.query(`INSERT INTO ventes_annuler (id, type_vente, quantite, bonus, observation, type_paiement, montant,
      prix_unitaire, date_vente, id_client, user, createdAt, updatedAt) VALUES (9001, 'usine', 50, 0, 'Erreur de client', 'total',
      17500, 350, :jour, :client, :user, NOW(), NOW())`, { replacements: { jour, client: client.id, user: caissier.user.id } });

    // Bon de ticket remis, opération de carte, réservation
    await Ticket.create({ quantite: 300, bonus: 0, id_client: client.id, nom_chauffeur: 'Moussa', marque_voiture: 'Toyota',
      statut: 'BON REMIS', date_remise_bon: new Date(), id_user_remise: caissier.user.id });
    const carte = await Carte.create({ numero: '482109375618', type: 'client', id_client: client.id, solde_sachets: 0, actif: true });
    await CarteMouvement.create({ id_carte: carte.id, type: 'retrait', quantite: 40, effet_solde: -40,
      id_user: caissier.user.id, date_operation: new Date() });
    await Reservation.create({ nom_prenom: 'Mariage Issa', telephone: '90112233', qte: 500, prix_unitaire: 300,
      date_livraison: ajouterJours(jour, 3), user: caissier.user.id });

    // Clôture de caisse avec une remise de 1 000 F de moins
    await sequelize.transaction(transaction => caisseService.cloturer({
      user: caissier.user, date: jour, idDestinataire: admin.user.id, montant: 58000, commentaire: 'Manque 1000', transaction,
    }));

    rapport = await admin.agent.get(`/rapport-utilisateur/voir?date=${jour}&user=${caissier.user.id}`);
  });

  test('la page s’affiche (en-tête, connexion, PDF) ; pas d’opérations de gestion pour un caissier', () => {
    expect(rapport.status).toBe(200);
    expect(rapport.text).toContain('Rapport journalier — Awa Caisse');
    expect(rapport.text).toContain('data-test="pdf"');
    expect(rapport.text).not.toContain('data-test="nb-gestion"');
    expect(rapport.text).not.toMatch(/data-test="premiere-connexion">—</); // connexion web de ce jour
  });

  test('ventes du jour de la personne seulement, avec les totaux', async () => {
    const r = await rapportUtilisateur.rapport({ idUser: caissier.user.id, jour });
    expect(r.ventes.totaux).toMatchObject({ nombre: 2, quantite: 300, bonus: 8, montant: 105000, payeJour: 55000, reste: 50000 });
    expect(r.ventes.liste.map(v => v.origine)).toEqual(['Vente', 'Vente']);
    expect(rapport.text).toMatch(/data-test="nb-ventes">2</);
    expect(rapport.text).toMatch(/data-test="montant-ventes">105\s000 F</);
  });

  test('argent encaissé : ventes du jour et ancienne dette', async () => {
    const r = await rapportUtilisateur.rapport({ idUser: caissier.user.id, jour });
    expect(r.versements.totaux).toMatchObject({ nombre: 3, total: 59000, jour: 55000, anciennes: 4000, nbAnciennes: 1 });
    expect(r.caisse.encaisse).toBe(59000);
    expect(rapport.text).toContain('ancienne dette du');
  });

  test('ventes annulées, bons de ticket, cartes, réservations', async () => {
    const r = await rapportUtilisateur.rapport({ idUser: caissier.user.id, jour });
    expect(r.annulees).toHaveLength(1);
    expect(r.annulees[0]).toMatchObject({ montant: 17500, motif: 'Erreur de client' });
    expect(r.tickets).toHaveLength(1);
    expect(r.tickets[0].personne).toBe('Moussa · Toyota');
    expect(r.cartes).toHaveLength(1);
    expect(r.cartes[0]).toMatchObject({ type: 'retrait', quantite: 40, numero: '482109375618' });
    expect(r.reservations).toHaveLength(1);
    expect(r.reservations[0]).toMatchObject({ nom: 'Mariage Issa', quantite: 500, montant: 150000, annulee: false });
    expect(rapport.text).toContain('Erreur de client');
    expect(rapport.text).toContain('Mariage Issa');
    expect(rapport.text).not.toContain('data-test="rien"');
  });

  test('caisse : clôture, remise en attente, écart', async () => {
    const r = await rapportUtilisateur.rapport({ idUser: caissier.user.id, jour });
    expect(r.caisse).toMatchObject({ cloturee: true, montantCloture: 59000 });
    expect(r.caisse.remise).toMatchObject({ statutBrut: 'en_attente', attendu: 59000, remis: 58000, ecart: -1000, commentaire: 'Manque 1000' });
    expect(rapport.text).toMatch(/data-test="ecart">−1\s000 F/);
  });

  test('journée vide : rien d’inventé, caisse pas clôturée', async () => {
    const page = (await admin.agent.get(`/rapport-utilisateur/voir?date=${ajouterJours(jour, -5)}&user=${caissier.user.id}`)).text;
    expect(page).toContain('Aucune vente ce jour-là.');
    expect(page).toContain('Aucun versement encaissé ce jour-là.');
    expect(page).toContain('data-test="non-cloturee"');
    expect(page).toContain('aucune vente annulée');
  });

  test('compte désactivé : le rapport reste visible', async () => {
    await User.update({ isActive: false }, { where: { id: caissier.user.id } });
    const page = (await admin.agent.get(`/rapport-utilisateur/voir?date=${jour}&user=${caissier.user.id}`)).text;
    expect(page).toContain('compte désactivé');
    await User.update({ isActive: true }, { where: { id: caissier.user.id } });
  });
});
