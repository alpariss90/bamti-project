// Commandes livrées par les revendeurs — fonctionnalités 1 (prise en charge), 2 (livraison par la synchronisation)
// et 3 (affichage web : badge, case grisée, « Libérer », paiement, historique).
// F1 : prise en charge (API mobile /api/mobile/commandes…) —
// liste des disponibles, prise (journée chargée, reste à vendre en entier, verrou : un seul revendeur), réservation
// dans le reste à vendre (ventes limitées), renoncer, commandes exclues (bon entamé, autre jour, sur une feuille),
// web : pas de tournée, ni modification / annulation / validation tant qu'elle est prise ; libérer (gestion, motif) ;
// libération automatique à la clôture ; historique.
const crypto = require('crypto');
const { viderBase, connecterWeb, connecterMobile, creerClient, pageApres, request, app, db, fermer, creerTourneeSansBonus } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const tournees = require('../../services/tournees');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Commande, CommandePrise, ChargementRevendeur, BonEnlevement, StockSachetEntree, VenteTmp, PaiementTmp, Vente, Paiement } = db;

const uuid = () => crypto.randomUUID();
const JOUR = aujourdhui();

let admin;
let gestionnaire;
let usine;
let ali;
let issa;
let client;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  ali = await connecterMobile({ nom: 'Ali Moussa' });
  issa = await connecterMobile({ nom: 'Issa Garba' });
  await creerClient({ nom: 'Anonyme', prenom: '' });
  client = await creerClient({ nom: 'Boutique', prenom: 'Awa' });
  await StockSachetEntree.create({ quantite: 10000, date_production: JOUR, observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

const mobile = (rev, methode, chemin, corps = {}) =>
  request(app)[methode](`/api/mobile${chemin}`).set('Authorization', `Bearer ${rev.token}`).send(corps);
const liste = async rev => (await mobile(rev, 'get', '/commandes')).body;
const prendre = (rev, c) => mobile(rev, 'post', `/commandes/${c.id}/prendre`);
const renoncer = (rev, c) => mobile(rev, 'post', `/commandes/${c.id}/renoncer`);
const web = async (agent, url, donnees = {}) => (await pageApres(agent, await agent.post(url).type('form').send(donnees))).text;

async function creerCommande(quantite = 100, date = JOUR) {
  // La page de réponse est lue : son message ne reste pas pour la requête suivante
  await web(admin.agent, '/commandes/createOrUpdate', { id_client: client.id, quantite, prix_unitaire: 350, date_commande: date });
  return Commande.findOne({ order: [['id', 'DESC']] });
}
const bonDe = c => BonEnlevement.findOne({ where: { origine_type: 'commande', origine_id: c.id } });

// Matin : demande → validation → chargement
async function charger(rev, quantite = 1000, bonus = 40) {
  await mobile(rev, 'post', '/journee/demande', { quantite, uuid: uuid() });
  const c = await ChargementRevendeur.findOne({ order: [['id', 'DESC']] });
  await jr.valider({ id_chargement: c.id, quantite, bonus, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: c.id, id_user: usine.user.id });
}

describe('prise en charge', () => {
  test('pas chargé : refusé ; chargé : prise, réservée dans le reste à vendre, historique', async () => {
    const c = await creerCommande(100);
    let l = await liste(ali);
    expect(l.disponibles.map(x => x.id)).toEqual([c.id]);
    expect(l.disponibles[0]).toMatchObject({ client: 'Boutique Awa', quantite: 100, prix_unitaire: 350, montant: 35000 });
    expect(l.peut_prendre).toBe(false);
    const refus = await prendre(ali, c);
    expect(refus.status).toBe(400);
    expect(refus.body.message).toContain('pas encore chargé');

    await charger(ali, 1000);
    const res = await prendre(ali, c);
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('prise en charge');
    expect(res.body).toMatchObject({ reste_a_vendre: 900, reserve: 100 });
    expect(res.body.mes_commandes.map(x => x.id)).toEqual([c.id]);
    expect(res.body.disponibles).toEqual([]);
    expect(await c.reload()).toMatchObject({ id_revendeur_prise: ali.user.id, quantite_prise: 100, statut: 'en attente' });
    expect(await CommandePrise.findOne()).toMatchObject({ action: 'prise', id_revendeur: ali.user.id, quantite: 100 });
    // L'état de la journée reflète la réservation
    const etat = (await mobile(ali, 'get', '/journee')).body.data;
    expect(etat).toMatchObject({ reste_a_vendre: 900, reserve_commandes: 100 });
  });

  test('un seul revendeur : l’autre ne la voit plus et est refusé', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await charger(issa);
    await prendre(ali, c);
    expect((await liste(issa)).disponibles).toEqual([]);
    const refus = await prendre(issa, c);
    expect(refus.status).toBe(400);
    expect(refus.body.message).toBe('Cette commande vient d’être prise par Ali Moussa.');
    // Reprendre sa propre commande : sans effet
    expect((await prendre(ali, c)).status).toBe(200);
    expect(await CommandePrise.count()).toBe(1);
  });

  test('reste à vendre insuffisant : refusé (pas de livraison partielle)', async () => {
    const c = await creerCommande(100);
    await charger(ali, 50, 2);
    const refus = await prendre(ali, c);
    expect(refus.body.message).toBe('Il ne vous reste que 50 sachet(s) à vendre : cette commande demande 100 sachets.');
  });

  test('ventes limitées par la réservation', async () => {
    const c = await creerCommande(100);
    await charger(ali, 1000);
    await prendre(ali, c);
    const vente = { uuid: uuid(), id_client: client.id, type_vente: 'livrer', quantite: 950, prix_unitaire: 350, type_paiement: 'total', date_vente: JOUR };
    const res = await mobile(ali, 'post', '/sync', { clients: [], ventes: [vente], paiements: [] });
    expect(JSON.stringify(res.body)).toContain('il ne reste que 900 sachet(s)');
  });

  test('renoncer : de nouveau disponible ; un autre revendeur ne peut pas renoncer à sa place', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    expect((await renoncer(issa, c)).body.message).toBe('Vous n’avez pas cette commande en charge.');
    const res = await renoncer(ali, c);
    expect(res.body).toMatchObject({ reste_a_vendre: 1000, reserve: 0 });
    expect(res.body.disponibles.map(x => x.id)).toEqual([c.id]);
    expect((await c.reload()).id_revendeur_prise).toBeNull();
    expect((await CommandePrise.findAll({ order: [['id', 'ASC']] })).map(h => h.action)).toEqual(['prise', 'renoncee']);
  });

  test('pas disponibles : bon entamé, commande d’un autre jour, commande sur une feuille ; en retard : disponible', async () => {
    await charger(ali);
    const entamee = await creerCommande(100);
    await stockEau.enlever({ id_bon: (await bonDe(entamee)).id, quantite: 10, id_user: usine.user.id });
    await creerCommande(100, ajouterJours(JOUR, 2));
    const surFeuille = await creerCommande(100);
    await creerTourneeSansBonus({ type: 'commande', ids_bons: [(await bonDe(surFeuille)).id], livreur: 'Issa', id_user: admin.user.id });
    const enRetard = await creerCommande(100, ajouterJours(JOUR, -2));
    const l = await liste(ali);
    expect(l.disponibles.map(x => x.id)).toEqual([enRetard.id]);
    expect(l.disponibles[0].en_retard).toBe(true);
    expect((await prendre(ali, entamee)).body.message).toContain('déjà partis');
    expect((await prendre(ali, surFeuille)).body.message).toContain('feuille de tournée');
  });
});

describe('web et tournées', () => {
  test('prise : pas de tournée, ni modification, annulation ou validation ; libérer (gestion, motif)', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    const bon = await bonDe(c);

    expect((await tournees.bonsDisponibles('commande')).map(b => b.id)).not.toContain(bon.id);
    await expect(creerTourneeSansBonus({ type: 'commande', ids_bons: [bon.id], livreur: 'Issa', id_user: admin.user.id }))
      .rejects.toThrow('prise en charge par un revendeur');

    const prise = 'Cette commande est prise en charge par Ali Moussa (revendeur) : libérez-la d’abord.';
    expect(await web(admin.agent, '/commandes/createOrUpdate', { id: c.id, id_client: client.id, quantite: 50, prix_unitaire: 350, date_commande: JOUR })).toContain(prise);
    expect(await web(admin.agent, `/commandes/delete/${c.id}`)).toContain(prise);
    expect(await web(admin.agent, `/commandes/valider/${c.id}`, { date_paiement: JOUR, montant_recu: 0 })).toContain(prise);
    expect(await c.reload()).toMatchObject({ statut: 'en attente', quantite: 100 });

    const caissier = await connecterWeb('caissier');
    expect((await caissier.agent.post(`/commandes/liberer/${c.id}`).type('form').send({ motif: 'x' })).headers.location).toBe('/');
    expect(await web(gestionnaire.agent, `/commandes/liberer/${c.id}`, { motif: '' })).toContain('Indiquez pourquoi');
    expect(await web(gestionnaire.agent, `/commandes/liberer/${c.id}`, { motif: 'Revendeur malade' })).toContain('libérée');
    expect((await c.reload()).id_revendeur_prise).toBeNull();
    expect(await CommandePrise.findOne({ where: { action: 'liberee' } })).toMatchObject({ motif: 'Revendeur malade', id_user: gestionnaire.user.id, id_revendeur: ali.user.id });
    expect((await tournees.bonsDisponibles('commande')).map(b => b.id)).toContain(bon.id);
  });
});

describe('clôture du revendeur', () => {
  test('les commandes prises et pas livrées sont libérées automatiquement', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    const { commandesLiberees } = await jr.cloturer({ id_revendeur: ali.user.id, date: JOUR });
    expect(commandesLiberees).toBe(1);
    expect((await c.reload()).id_revendeur_prise).toBeNull();
    expect(await CommandePrise.findOne({ where: { action: 'liberee' } })).toMatchObject({ motif: 'Libérée à la clôture du revendeur (pas livrée)' });
    // Journée clôturée : plus de prise possible
    expect((await prendre(ali, c)).body.message).toContain('journée est clôturée');
  });
});

// ── Fonctionnalité 2 : livraison (vente du revendeur reçue par la synchronisation) ──────────────────────────
const sync = (rev, ventes = [], paiements = []) => mobile(rev, 'post', '/sync', { clients: [], ventes, paiements });
// Le téléphone envoie des valeurs fausses exprès : le serveur impose client, quantité et prix de la commande
const livraison = (c, type_paiement = 'total', extra = {}) => ({
  uuid: uuid(), id_commande: c.id, id_client: 999, type_vente: 'usine', quantite: 1, prix_unitaire: 1, type_paiement, date_vente: JOUR, ...extra,
});
const versement = (v, montant) => ({ uuid: uuid(), vente_uuid: v.uuid, montant, date: JOUR });

describe('livraison', () => {
  test('payé tout : vente imposée (client, quantité, prix), commande livrée, bon clôturé, réservation devenue vente', async () => {
    const c = await creerCommande(100);
    await charger(ali, 1000);
    await prendre(ali, c);
    const v = livraison(c, 'total');
    const res = await sync(ali, [v], [versement(v, 35000)]);
    expect(res.body.resultats.erreurs).toEqual([]);
    const vt = await VenteTmp.findOne({ where: { uuid: v.uuid } });
    expect(vt).toMatchObject({ id_commande: c.id, quantite: 100, prix_unitaire: 350, montant: 35000, type_vente: 'livrer', type_paiement: 'total', user: ali.user.id });
    expect(await c.reload()).toMatchObject({ statut: 'livrée', livreur: 'Ali Moussa (revendeur)', id_vente_tmp: vt.id, id_revendeur_prise: ali.user.id });
    expect((await bonDe(c)).statut).toBe('cloture');
    expect(await CommandePrise.findOne({ where: { action: 'livree' } })).toMatchObject({ quantite: 100, anomalie: false });
    const etat = (await mobile(ali, 'get', '/journee')).body.data;
    expect(etat).toMatchObject({ vendu: 100, reste_a_vendre: 900, reserve_commandes: 0, encaisse: 35000 });
    // L'usine ne peut plus rien remettre sur le bon de la commande
    await expect(stockEau.enlever({ id_bon: (await bonDe(c)).id, quantite: 1, id_user: usine.user.id })).rejects.toThrow();
    // Renvoyée : déjà reçue, rien en double
    const encore = await sync(ali, [v], []);
    expect(encore.body.resultats.deja_recus).toBe(1);
    expect(await VenteTmp.count()).toBe(1);
    expect(await CommandePrise.count({ where: { action: 'livree' } })).toBe(1);
  });

  test('pas payé : acceptée sans paiement, dette du client après la clôture ; payé en partie : encaissé', async () => {
    const c1 = await creerCommande(100);
    const c2 = await creerCommande(50);
    await charger(ali, 1000);
    await prendre(ali, c1);
    await prendre(ali, c2);
    const v1 = livraison(c1, 'echellonner');
    const v2 = livraison(c2, 'echellonner');
    const res = await sync(ali, [v1, v2], [versement(v2, 10000)]);
    expect(res.body.resultats.erreurs).toEqual([]);
    expect(await PaiementTmp.count()).toBe(1);
    expect((await mobile(ali, 'get', '/journee')).body.data.encaisse).toBe(10000);
    await jr.cloturer({ id_revendeur: ali.user.id, date: JOUR, id_destinataire: gestionnaire.user.id, montant: 10000 });
    const officielle = await Vente.findOne({ where: { montant: 35000 } });
    expect(officielle).toMatchObject({ quantite: 100, type_paiement: 'echellonner', user: ali.user.id });
    expect(await Paiement.count({ where: { id_vente: officielle.id } })).toBe(0);
    expect((await admin.agent.get('/ventes/redevable')).text).toContain('Boutique');
  });

  test('la réservation compte pour sa propre livraison (tout le chargement vendu)', async () => {
    const c = await creerCommande(100);
    await charger(ali, 1000);
    await prendre(ali, c);
    const normale = { uuid: uuid(), id_client: client.id, type_vente: 'usine', quantite: 900, prix_unitaire: 350, type_paiement: 'total', date_vente: JOUR };
    expect((await sync(ali, [normale])).body.resultats.erreurs).toEqual([]);
    expect((await sync(ali, [livraison(c)])).body.resultats.erreurs).toEqual([]);
    expect((await mobile(ali, 'get', '/journee')).body.data).toMatchObject({ vendu: 1000, reste_a_vendre: 0 });
  });

  test('libérée entre-temps : acceptée « à vérifier » ; vérifiée par l’admin', async () => {
    const c = await creerCommande(100);
    await charger(ali, 1000);
    await prendre(ali, c);
    await web(gestionnaire.agent, `/commandes/liberer/${c.id}`, { motif: 'injoignable' });
    expect((await sync(ali, [livraison(c)])).body.resultats.erreurs).toEqual([]);
    expect(await c.reload()).toMatchObject({ statut: 'livrée', id_revendeur_prise: ali.user.id });
    const l = await CommandePrise.findOne({ where: { action: 'livree' } });
    expect(l).toMatchObject({ anomalie: true, motif: 'Livrée après sa libération' });
    let html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).toContain(`data-livraison="${l.id}"`);
    expect(await web(admin.agent, `/revendeurs/verifier/livraison/${l.id}`, { commentaire: 'Vu avec le client' })).toContain('Livraison vérifiée.');
    expect((await l.reload()).anomalie_verifiee_par).toBe(admin.user.id);
    html = (await admin.agent.get('/revendeurs/verifier')).text;
    expect(html).not.toContain(`data-livraison="${l.id}"`);
  });

  test('refusée : prise par un autre, annulée, sur une feuille de tournée', async () => {
    const c = await creerCommande(100);
    await charger(ali, 1000);
    await charger(issa, 1000);
    await prendre(ali, c);
    let erreurs = (await sync(issa, [livraison(c)])).body.resultats.erreurs;
    expect(erreurs[0]).toContain('prise par un autre revendeur : voyez le gestionnaire');

    await web(gestionnaire.agent, `/commandes/liberer/${c.id}`, { motif: 'x' });
    await creerTourneeSansBonus({ type: 'commande', ids_bons: [(await bonDe(c)).id], livreur: 'Moussa', id_user: admin.user.id });
    erreurs = (await sync(ali, [livraison(c)])).body.resultats.erreurs;
    expect(erreurs[0]).toContain('sur une feuille de tournée');

    const c2 = await creerCommande(50);
    await web(admin.agent, `/commandes/delete/${c2.id}`);
    erreurs = (await sync(ali, [livraison(c2)])).body.resultats.erreurs;
    expect(erreurs[0]).toContain('déjà livrée ou annulée');
    expect(await VenteTmp.count()).toBe(0);
  });
});

// ── Fonctionnalité 3 : affichage sur le web ─────────────────────────────────────────────────────────────
const ligneCommande = (html, id) => html.match(new RegExp(`<tr[^>]*data-commande="${id}"[\\s\\S]*?</tr>`))[0];

describe('web : commandes prises ou livrées par un revendeur', () => {
  test('Gestion des commandes : badge, « Libérer » (gestion), plus de Valider ; caissier : badge sans « Libérer »', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    let ligne = ligneCommande((await admin.agent.get('/commandes/index')).text, c.id);
    expect(ligne).toContain(`data-prise="${c.id}"`);
    expect(ligne).toContain('Prise en charge par Ali Moussa (revendeur)');
    expect(ligne).toContain(`data-liberer="${c.id}"`);
    expect(ligne).toContain('Prise par un revendeur');
    expect(ligne).not.toContain('ouvrirValidation');
    expect(ligne).toContain(`data-historique="${c.id}"`);
    expect(ligne).toContain('Prise en charge');
    const caissier = await connecterWeb('caissier');
    ligne = ligneCommande((await caissier.agent.get('/commandes/index')).text, c.id);
    expect(ligne).toContain(`data-prise="${c.id}"`);
    expect(ligne).not.toContain('data-liberer');
  });

  test('Commandes du jour : case grisée « Prise par … (revendeur) », « Libérer » ramène sur la page', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    const ligne = ligneCommande((await gestionnaire.agent.get('/commandes/jour')).text, c.id);
    expect(ligne).toMatch(/class="commande-checkbox-jour" value="\d+" disabled/);
    expect(ligne).toContain('Prise par Ali Moussa (revendeur)');
    expect(ligne).toContain(`data-liberer="${c.id}"`);
    const res = await gestionnaire.agent.post(`/commandes/liberer/${c.id}`).type('form').send({ motif: 'absent', retour: 'jour' });
    expect(res.headers.location).toBe('/commandes/jour');
    const apres = ligneCommande((await pageApres(gestionnaire.agent, res)).text, c.id);
    expect(apres).not.toContain('disabled');
  });

  test('livrée par un revendeur : paiement (pas payé → payé en partie → payé) et historique', async () => {
    const c = await creerCommande(100);
    await charger(ali);
    await prendre(ali, c);
    const v = livraison(c, 'echellonner');
    await sync(ali, [v]);
    let ligne = ligneCommande((await admin.agent.get('/commandes/index')).text, c.id);
    expect(ligne).toContain('Livrée');
    expect(ligne).toContain('Ali Moussa (revendeur)');
    expect(ligne).toContain('data-paiement="impaye"');
    expect(ligne).not.toContain('data-prise');
    await sync(ali, [], [versement(v, 10000)]);
    ligne = ligneCommande((await admin.agent.get('/commandes/index')).text, c.id);
    expect(ligne).toContain('data-paiement="partiel"');
    expect(ligne).toMatch(/reste 25\D000 F/);
    await sync(ali, [], [versement(v, 25000)]);
    ligne = ligneCommande((await admin.agent.get('/commandes/index')).text, c.id);
    expect(ligne).toContain('data-paiement="paye"');
    expect(ligne).toContain('Livrée');
    expect(ligne).toContain('Prise en charge');
  });
});
