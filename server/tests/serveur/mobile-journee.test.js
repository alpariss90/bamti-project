// Étape 1 bis, fonctionnalité 5 : API mobile de la journée du revendeur (/api/mobile/journee…) et règles appliquées
// à la synchronisation — état du jour, demande, ventes bloquées puis limitées, clôture (validation automatique,
// remise d'argent ou « rien à remettre »), remise annulée / renvoyée, journée oubliée, sécurité.
const crypto = require('crypto');
const { viderBase, connecterWeb, connecterMobile, creerClient, request, app, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { JourneeRevendeur, ChargementRevendeur, Vente, Paiement, CaisseRemise, CaisseJournee, StockSachetEntree } = db;

const uuid = () => crypto.randomUUID();
const JOUR = aujourdhui();

let mobile;
let gestionnaire;
let usine;
let client;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  mobile = await connecterMobile({ nom: 'Ali Moussa' });
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  client = await creerClient();
  await StockSachetEntree.create({ quantite: 5000, date_production: JOUR, observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const api = (methode, chemin, corps = {}, token = mobile.token) =>
  request(app)[methode](`/api/mobile/journee${chemin}`).set('Authorization', `Bearer ${token}`).send(corps);
const etat = async (token = mobile.token) => (await request(app).get('/api/mobile/journee').set('Authorization', `Bearer ${token}`)).body.data;
const sync = (corps, token = mobile.token) => request(app).post('/api/mobile/sync').set('Authorization', `Bearer ${token}`).send({ clients: [], ventes: [], paiements: [], ...corps });

const vente = (quantite, extra = {}) => ({
  uuid: uuid(), id_client: client.id, type_vente: 'livrer', quantite, prix_unitaire: 25, type_paiement: 'total', date_vente: JOUR, observation: null, ...extra,
});
const versement = (v, montant, extra = {}) => ({ uuid: uuid(), vente_uuid: v.uuid, montant, date: JOUR, observation: null, ...extra });

// Matin : demande (application) → validation (gestionnaire) → chargement (usine)
async function journeeChargee(quantite = 1000, bonus = 40) {
  await api('post', '/demande', { quantite, uuid: uuid() });
  const c = await ChargementRevendeur.findOne({ order: [['id', 'DESC']] });
  await jr.valider({ id_chargement: c.id, quantite, bonus, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: c.id, id_user: usine.user.id });
  return c.reload();
}

describe('état du jour et demande', () => {
  test('état initial : pas de demande, ventes fermées, destinataires = gestionnaires et admin', async () => {
    await connecterWeb('admin');
    await connecterWeb('caissier');
    const e = await etat();
    expect(e).toMatchObject({ date: JOUR, chargement: null, ventes_ouvertes: false, encaisse: 0, remise: null, journee_a_cloturer: null });
    expect(e.journee.statut).toBe('ouverte');
    expect(e.destinataires.map(d => d.profil).sort()).toEqual(['admin', 'gestionnaire']);
  });

  test('demande, puis modification et annulation tant qu\'elle n\'est pas validée', async () => {
    const u = uuid();
    let res = await api('post', '/demande', { quantite: 1000, uuid: u });
    expect(res.body.data.chargement).toMatchObject({ statut: 'demandee', quantite_demandee: 1000 });
    await api('post', '/demande', { quantite: 1000, uuid: u }); // renvoi : pas de doublon
    expect(await ChargementRevendeur.count()).toBe(1);

    res = await api('put', '/demande', { quantite: 1200 });
    expect(res.body.data.chargement.quantite_demandee).toBe(1200);
    res = await api('delete', '/demande');
    expect(res.body.data.chargement.statut).toBe('annulee');
  });

  test('après validation : le bon et son QR, ventes encore fermées ; après chargement : ventes ouvertes', async () => {
    await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    const c = await ChargementRevendeur.findOne();
    await jr.valider({ id_chargement: c.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
    let e = await etat();
    expect(e.chargement).toMatchObject({ statut: 'validee', quantite: 1000, bonus: 40 });
    expect(e.bon.code).toMatch(/^\d{10}$/);
    expect(e.bon.qr_svg).toContain('<svg');
    expect(e.ventes_ouvertes).toBe(false);
    expect((await api('put', '/demande', { quantite: 900 })).status).toBe(400);

    await jr.charger({ id_chargement: c.id, id_user: usine.user.id });
    e = await etat();
    expect(e).toMatchObject({ ventes_ouvertes: true, charge: 1000, vendu: 0, reste_a_vendre: 1000 });
  });

  // Plusieurs chargements par jour (décisions du 2026-12-12)
  test("nouvelle demande : refusée tant qu'il reste à vendre, acceptée quand tout est vendu ; chargé et bonus additionnés", async () => {
    let e = await etat();
    expect(e.nouvelle_demande).toEqual({ permise: true, motif: null });
    expect(e).toMatchObject({ nb_charges: 0, bonus_total: 0 });

    await journeeChargee(1000, 40);
    e = await etat();
    expect(e).toMatchObject({ nb_charges: 1, bonus_total: 40 });
    expect(e.nouvelle_demande.permise).toBe(false);
    expect(e.nouvelle_demande.motif).toMatch(/Il vous reste 1.000 sachet/);
    let res = await api('post', '/demande', { quantite: 500, uuid: uuid() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Il vous reste/);

    await sync({ ventes: [vente(1000)] });
    expect((await etat()).nouvelle_demande).toEqual({ permise: true, motif: null });
    res = await api('post', '/demande', { quantite: 500, uuid: uuid() });
    expect(res.status).toBe(200);
    // « chargement » = le dernier (la nouvelle demande) ; le chargé du jour reste, les ventes restent ouvertes
    expect(res.body.data).toMatchObject({ chargement: { statut: 'demandee', quantite_demandee: 500 }, charge: 1000, nb_charges: 1, ventes_ouvertes: true });
    expect(res.body.data.nouvelle_demande.motif).toMatch(/déjà une demande en attente/);

    const c2 = await ChargementRevendeur.findOne({ order: [['id', 'DESC']] });
    await jr.valider({ id_chargement: c2.id, quantite: 500, bonus: 20, id_user: gestionnaire.user.id });
    await jr.charger({ id_chargement: c2.id, id_user: usine.user.id });
    e = await etat();
    expect(e).toMatchObject({ nb_charges: 2, bonus_total: 60, charge: 1500, vendu: 1000, reste_a_vendre: 500 });
  });

  test("journée clôturée ou journée d'hier à clôturer : nouvelle demande pas permise (avec le motif)", async () => {
    const hier = ajouterJours(JOUR, -1);
    const j = await JourneeRevendeur.create({ id_user: mobile.user.id, date_journee: hier });
    await ChargementRevendeur.create({ id_journee: j.id, quantite_demandee: 500, quantite: 500, bonus: 0, statut: 'chargee', id_user_demande: mobile.user.id });
    expect((await etat()).nouvelle_demande).toEqual({ permise: false, motif: 'Clôturez d’abord votre journée précédente.' });
    await api('post', '/cloturer', { date: hier });
    await api('post', '/cloturer', {});
    expect((await etat()).nouvelle_demande).toEqual({ permise: false, motif: 'Journée clôturée : plus de demande aujourd’hui.' });
  });

  test('un revendeur ne voit que sa journée', async () => {
    await journeeChargee();
    const autre = await connecterMobile();
    expect((await etat(autre.token)).chargement).toBeNull();
  });
});

describe('synchronisation : règles de la journée', () => {
  test('vente refusée tant que le chargement n\'est pas fait', async () => {
    await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    const res = await sync({ ventes: [vente(10)] });
    expect(res.body.resultats.ventes).toBe(0);
    expect(res.body.resultats.erreurs[0]).toMatch(/Chargement pas encore validé/);
  });

  test('ventes acceptées dans la limite du chargé, refusées au-delà (le bonus ne compte pas)', async () => {
    await journeeChargee(1000, 40);
    let res = await sync({ ventes: [vente(600), vente(400)] });
    expect(res.body.resultats.ventes).toBe(2);
    res = await sync({ ventes: [vente(1)] });
    expect(res.body.resultats.erreurs[0]).toMatch(/ne reste que 0/);
    expect((await etat()).reste_a_vendre).toBe(0);
  });

  test('les routes directes (vente / versement sans passer par la journée) n\'existent plus', async () => {
    const v = await request(app).post('/api/mobile/ventes').set('Authorization', `Bearer ${mobile.token}`).send(vente(10));
    const p = await request(app).post('/api/mobile/paiements').set('Authorization', `Bearer ${mobile.token}`).send({ id_vente: 1, montant: 10 });
    // Route inconnue : l'application redirige (302) ; l'essentiel est que rien ne soit créé
    expect(v.status).not.toBe(200);
    expect(p.status).not.toBe(200);
    expect(await Vente.count()).toBe(0);
    expect(await Paiement.count()).toBe(0);
  });
});

describe('clôture', () => {
  test('validation automatique des ventes, remise vers le gestionnaire, journée clôturée, plus rien accepté', async () => {
    await journeeChargee();
    const v1 = vente(100);
    const v2 = vente(40, { type_paiement: 'echellonner' });
    await sync({ ventes: [v1, v2], paiements: [versement(v1, 2500), versement(v2, 500)] });
    expect((await etat()).encaisse).toBe(3000);

    const res = await api('post', '/cloturer', { id_destinataire: gestionnaire.user.id, montant: 3000 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ journee: { statut: 'cloturee', cloture_par: 'revendeur' }, ventes_ouvertes: false });
    expect(res.body.data.remise).toMatchObject({ statut: 'en_attente', montant_remis: 3000, destinataire: { id: gestionnaire.user.id } });

    // Ventes et versements validés, à son nom
    expect(await Vente.count({ where: { user: mobile.user.id } })).toBe(2);
    expect(await Paiement.sum('montant', { where: { id_user: mobile.user.id } })).toBe(3000);
    const journee = await JourneeRevendeur.findOne();
    expect(journee).toMatchObject({ statut: 'cloturee', cloture_par: 'revendeur', id_user_cloture: mobile.user.id });
    expect(journee.id_caisse_journee).toBe((await CaisseJournee.findOne()).id);

    // Après la clôture : plus de vente, plus de versement pour ce jour
    const apres = await sync({ ventes: [vente(5)], paiements: [versement(v2, 100)] });
    expect(apres.body.resultats.erreurs).toHaveLength(2);
    expect(apres.body.resultats.erreurs.join(' ')).toMatch(/clôturée/);
  });

  test('rien encaissé (tout à crédit) : clôture sans remise', async () => {
    await journeeChargee();
    await sync({ ventes: [vente(100, { type_paiement: 'echellonner' })] });
    const res = await api('post', '/cloturer', {});
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ journee: { statut: 'cloturee' }, remise: null, encaisse: 0 });
    expect(await CaisseRemise.count()).toBe(0);
    expect(await Vente.count()).toBe(1);
  });

  test('montant remis inférieur sans commentaire : refusé, rien n\'est enregistré', async () => {
    await journeeChargee();
    const v = vente(100);
    await sync({ ventes: [v], paiements: [versement(v, 2500)] });
    const res = await api('post', '/cloturer', { id_destinataire: gestionnaire.user.id, montant: 2000 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expliquez l’écart/);
    expect((await JourneeRevendeur.findOne()).statut).toBe('ouverte');
    expect(await Vente.count()).toBe(0);
    expect(await CaisseJournee.count()).toBe(0);
  });

  test('demande jamais validée : annulée par la clôture', async () => {
    await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    const res = await api('post', '/cloturer', {});
    expect(res.status).toBe(200);
    expect((await ChargementRevendeur.findOne()).statut).toBe('annulee');
  });

  test('chargement validé mais pas fait : clôture refusée', async () => {
    await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    const c = await ChargementRevendeur.findOne();
    await jr.valider({ id_chargement: c.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
    const res = await api('post', '/cloturer', {});
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/voyez le gestionnaire/);
  });

  test('une journée ne se clôture qu\'une fois', async () => {
    await journeeChargee();
    await api('post', '/cloturer', {});
    const res = await api('post', '/cloturer', {});
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/déjà clôturée/);
  });
});

describe('remise d\'argent après la clôture', () => {
  async function clotureAvecRemise() {
    await journeeChargee();
    const v = vente(100);
    await sync({ ventes: [v], paiements: [versement(v, 2500)] });
    await api('post', '/cloturer', { id_destinataire: gestionnaire.user.id, montant: 2500 });
    return CaisseRemise.findOne();
  }

  test('annuler une remise en attente, puis la renvoyer', async () => {
    await clotureAvecRemise();
    let res = await api('post', '/remise/annuler', {});
    expect(res.body.data).toMatchObject({ remise: { statut: 'annulee' }, argent_chez_moi: true });
    res = await api('post', '/remise/renvoyer', { id_destinataire: gestionnaire.user.id, montant: 2500 });
    expect(res.body.data.remise).toMatchObject({ statut: 'en_attente', montant_remis: 2500 });
  });

  test('refusée par le gestionnaire (motif visible), puis renvoyée corrigée', async () => {
    const remise = await clotureAvecRemise();
    await gestionnaire.agent.post(`/caisse/remises/${remise.id}/refuser`).type('form').send({ commentaire_refus: 'il manque 500 F' });
    let e = await etat();
    expect(e.remise).toMatchObject({ statut: 'refusee', motif_refus: 'il manque 500 F' });
    const res = await api('post', '/remise/renvoyer', { id_destinataire: gestionnaire.user.id, montant: 2000, commentaire: 'erreur de monnaie' });
    expect(res.status).toBe(200);
    e = await etat();
    expect(e.remise).toMatchObject({ statut: 'en_attente', montant_remis: 2000, commentaire_ecart: 'erreur de monnaie' });
  });

  test('pas d\'annulation sans remise en attente', async () => {
    await journeeChargee();
    const res = await api('post', '/remise/annuler', {});
    expect(res.status).toBe(400);
  });
});

describe('journée oubliée', () => {
  test('la demande du jour est bloquée tant que la journée d\'hier (chargée) n\'est pas clôturée', async () => {
    const hier = ajouterJours(JOUR, -1);
    const j = await JourneeRevendeur.create({ id_user: mobile.user.id, date_journee: hier });
    await ChargementRevendeur.create({ id_journee: j.id, quantite_demandee: 500, quantite: 500, bonus: 0, statut: 'chargee', id_user_demande: mobile.user.id });

    expect((await etat()).journee_a_cloturer).toEqual({ date: hier });
    let res = await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Clôturez d’abord votre journée/);

    res = await api('post', '/cloturer', { date: hier });
    expect(res.status).toBe(200);
    expect((await j.reload()).statut).toBe('cloturee');
    res = await api('post', '/demande', { quantite: 1000, uuid: uuid() });
    expect(res.status).toBe(200);
  });
});
