// Rapport journalier d'un utilisateur, fonctionnalité 3 (2026-12-28) : rapport du gestionnaire = le bloc du caissier
// + ses opérations de gestion (commandes, dépenses, revendeurs, envois refusés, argent reçu, tournées, sorties
// chauffeur, tickets créés, services de l'usine, saisies de secours pour l'usine) — services/rapportUtilisateur.js.
const crypto = require('crypto');
const { viderBase, connecterWeb, creerClient, creerUtilisateur, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const caisseService = require('../../services/caisse');
const rapportUtilisateur = require('../../services/rapportUtilisateur');

const {
  Vente, Paiement, TypeDepense, Commande, CommandePrise, JourneeRevendeur, ChargementRevendeur, EnvoiRefuse, Tournee,
  SortieChauffeur, ServiceUsine, StockSachetEntree, Inventaire, MouvementStock, Ticket, sequelize,
} = db;

const jour = aujourdhui();

let admin;
let gest;
let client;
let r; // rapport du gestionnaire (service)
let page; // rapport du gestionnaire (page)

const poster = async (qui, url, donnees) => (await pageApres(qui.agent, await qui.agent.post(url).type('form').send(donnees))).text;
const sectionDe = cle => r.gestion.sections.find(s => s.cle === cle);

beforeAll(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  gest = await connecterWeb('gestionnaire', { nom: 'Gérant Moussa' });
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  const id = gest.user.id;

  // Bloc caissier : une vente encaissée par le gestionnaire
  const v = await Vente.create({ type_vente: 'usine', quantite: 100, bonus: 0, prix_unitaire: 350, montant: 35000,
    type_paiement: 'total', date_vente: jour, id_client: client.id, user: id, bonus_origine: 'vente' });
  await Paiement.create({ id_vente: v.id, montant: 35000, date: jour, id_user: id });

  // Commande créée puis modifiée (sur le site), libérée d'un revendeur
  await poster(gest, '/commandes/createOrUpdate', { id_client: client.id, quantite: 200, prix_unitaire: 350, date_commande: jour });
  const commande = await Commande.findOne({ order: [['id', 'DESC']] });
  await poster(gest, '/commandes/createOrUpdate', { id: commande.id, id_client: client.id, quantite: 250, prix_unitaire: 350, date_commande: jour });
  const revendeur = await creerUtilisateur('revendeur', { nom: 'Rev Issa' });
  await CommandePrise.create({ id_commande: commande.id, id_revendeur: revendeur.id, action: 'liberee', motif: 'Pas venu',
    id_user: id, date_action: new Date() });

  // Dépense saisie sur le site
  const type = await TypeDepense.create({ libelle: 'Carburant' });
  await poster(gest, '/depenses/createOrUpdate', { id_type_depense: type.id, date_depense: jour, montant_depense: 5000, observation: 'Gasoil' });

  // Revendeur : demande saisie en secours, validée par le gestionnaire ; clôture de secours d'une autre journée
  const journee = await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: jour, statut: 'ouverte' });
  await ChargementRevendeur.create({ id_journee: journee.id, quantite_demandee: 500, quantite: 500, bonus: 20, statut: 'validee',
    source_demande: 'web', id_user_demande: id, id_user_validation: id, date_validation: new Date() });
  await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: ajouterJours(jour, -1), statut: 'cloturee',
    cloture_par: 'gestionnaire', id_user_cloture: id, date_cloture: new Date(), commentaire_cloture: 'Téléphone cassé' });

  // Envoi refusé rejeté par le gestionnaire
  await EnvoiRefuse.create({ uuid: crypto.randomUUID(), id_revendeur: revendeur.id, type: 'vente', contenu: '{}',
    motif: 'Il ne reste que 10 sachets', statut: 'rejetee', premier_envoi: new Date(), dernier_envoi: new Date(),
    decide_par: id, decide_le: new Date(), motif_decision: 'Vente en double' });

  // Argent reçu : la caissière clôture et remet au gestionnaire, qui accepte
  const caissiere = await creerUtilisateur('caissier', { nom: 'Awa Caisse' });
  const vc = await Vente.create({ type_vente: 'usine', quantite: 50, bonus: 0, prix_unitaire: 350, montant: 17500,
    type_paiement: 'total', date_vente: jour, id_client: client.id, user: caissiere.id, bonus_origine: 'vente' });
  await Paiement.create({ id_vente: vc.id, montant: 17500, date: jour, id_user: caissiere.id });
  const { remise } = await sequelize.transaction(transaction => caisseService.cloturer({
    user: caissiere, date: jour, idDestinataire: id, montant: 17000, commentaire: 'Manque 500', transaction }));
  await sequelize.transaction(transaction => caisseService.accepter({ user: gest.user, idRemise: remise.id, transaction }));

  // Tournée créée, sortie répartie, service ouvert, ticket créé, saisies de secours pour l'usine
  await Tournee.create({ code: '5550001112', type: 'commande', date_tournee: jour, livreur: 'Issa', immatriculation: 'AB 123',
    statut: 'preparee', id_user_creation: id });
  await SortieChauffeur.create({ date_sortie: jour, chauffeur: 'Ali', immatriculation: 'NE 45', quantite: 300, statut: 'repartie',
    ramene: 20, vendu: 270, bonus: 0, manque: 10, id_user: admin.user.id, id_user_repartition: id, date_repartition: new Date() });
  const usine = await creerUtilisateur('usine', { nom: 'Salif Usine' });
  await ServiceUsine.create({ id_user: usine.id, statut: 'ouvert', ouvert_le: new Date(), id_user_ouverture: id, stock_debut: 1000 });
  await Ticket.create({ quantite: 150, bonus: 6, id_client: client.id, nom_chauffeur: 'Moussa', marque_voiture: 'Toyota',
    statut: 'NON LIVRE', id_user: id });
  await StockSachetEntree.create({ quantite: 800, date_production: jour, observation: 'Nuit', id_user: id });
  await MouvementStock.create({ uuid: crypto.randomUUID(), type: 'perte', quantite: -5, id_user: id, source: 'web',
    date_operation: new Date(), motif: 'Percés ou éclatés' });
  await Inventaire.create({ date_inventaire: jour, stock_compte: 990, stock_calcule: 1000, ecart: -10, id_user: id });

  r = await rapportUtilisateur.rapport({ idUser: id, jour });
  page = (await admin.agent.get(`/rapport-utilisateur/voir?date=${jour}&user=${id}`)).text;
});

afterAll(fermer);

test('le gestionnaire est proposé et son rapport s’affiche', async () => {
  const choix = (await admin.agent.get('/rapport-utilisateur/index')).text;
  expect(choix).toContain('Gérant Moussa (Gestionnaire)');
  expect(page).toContain('Rapport journalier — Gérant Moussa');
  expect(page).toContain('data-test="nb-gestion"');
});

test('le bloc du caissier est repris (ventes, encaissé)', () => {
  expect(r.ventes.totaux).toMatchObject({ nombre: 1, montant: 35000 });
  expect(r.caisse.encaisse).toBe(35000);
});

test('commandes : créée, modifiée, libérée', () => {
  const s = sectionDe('commandes');
  expect(s.lignes.map(l => l.action).sort()).toEqual(['Créée', 'Libérée', 'Modifiée']);
  expect(s.lignes.find(l => l.action === 'Libérée').detail).toContain('prise par Rev Issa — Pas venu');
  // date_commande est une DATETIME : affichée JJ/MM/AAAA
  expect(s.lignes.find(l => l.action === 'Créée').detail).toBe(`pour le ${jour.split('-').reverse().join('/')}`);
});

test('dépenses : saisie (montant, état)', () => {
  const s = sectionDe('depenses');
  expect(s.lignes).toHaveLength(1);
  expect(s.lignes[0]).toMatchObject({ action: 'Saisie', type: 'Carburant', montant: 5000, etat: 'En attente de validation' });
});

test('revendeurs : demande de secours, validation, clôture de secours ; envoi rejeté', () => {
  const actions = sectionDe('revendeurs').lignes.map(l => l.action).sort();
  expect(actions).toEqual(['Clôture de secours', 'Demande saisie en secours', 'Demande validée']);
  expect(sectionDe('revendeurs').lignes.find(l => l.action === 'Demande validée').detail).toContain('+ 20 de bonus');
  expect(sectionDe('envois').lignes[0]).toMatchObject({ decision: 'Rejeté', revendeur: 'Rev Issa', motifDecision: 'Vente en double' });
});

test('argent reçu : remise de la caissière avec l’écart', () => {
  const l = sectionDe('remises').lignes[0];
  expect(l).toMatchObject({ decision: 'Reçue', attendu: 17500, remis: 17000, ecart: -500 });
  expect(l.de).toContain('Awa Caisse');
});

test('tournée, sortie, ticket, service, saisies pour l’usine', () => {
  expect(sectionDe('tournees').lignes[0]).toMatchObject({ action: 'Feuille créée', livreur: 'Issa · AB 123' });
  expect(sectionDe('sorties').lignes[0]).toMatchObject({ consomme: 280, vendu: 270, manque: 10 });
  expect(sectionDe('ticketsCrees').lignes[0]).toMatchObject({ sachets: 150, bonus: 6, personne: 'Moussa · Toyota' });
  expect(sectionDe('services').lignes[0]).toMatchObject({ action: 'Service ouvert', personne: 'Salif Usine' });
  expect(sectionDe('usine').lignes.map(l => l.action).sort()).toEqual(['Inventaire', 'Perte ou casse', 'Production']);
  expect(r.gestion.nbOperations).toBe(16);
  expect(r.gestion.vides).toEqual([]);
});

test('la page montre chaque section avec ses lignes', () => {
  for (const cle of ['commandes', 'depenses', 'revendeurs', 'envois', 'remises', 'tournees', 'sorties', 'ticketsCrees', 'services', 'usine']) {
    expect(page).toContain(`data-section="${cle}"`);
  }
  expect(page).toContain('Vente en double');
  expect(page).toContain('Salif Usine');
});

test('journée sans opération de gestion : sections résumées en une phrase', async () => {
  const vide = (await admin.agent.get(`/rapport-utilisateur/voir?date=${ajouterJours(jour, -10)}&user=${gest.user.id}`)).text;
  expect(vide).toContain('data-test="gestion-vides"');
  expect(vide).not.toContain('data-section=');
});
