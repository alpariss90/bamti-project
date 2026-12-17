// Bonus clients, fonctionnalité 4 : tournées de commandes (décisions du 2026-12-17) — création réservée à l'admin et
// au gestionnaire (le caissier réimprime), bonus par ligne obligatoire à partir de 50 sachets (0 accepté), plafond,
// jamais pour « Anonyme », une seule fois par commande ; feuille (Bonus offert, À charger) ; départ et retour en
// tout ou rien ; tout revenu ou ligne laissée → bonus retiré du bon (redonnable) ; annulation de la feuille ;
// validation : le client paie le livré sans le bonus ; API de l'application usine (bonus, à charger).
const { viderBase, connecterWeb, creerClient, creerUtilisateur, pageApres, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const STOCK = require('../../config/stock');

const { Commande, BonEnlevement, Tournee, TourneeLigne, Vente, StockSachetEntree } = db;

let admin;
let gestionnaire;
let caissier;
let anonyme;
let ali;
let halima;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
  caissier = await connecterWeb('caissier');
  anonyme = await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = client Anonyme
  ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  halima = await creerClient({ nom: 'Maison', prenom: 'Halima' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
async function commande(client, quantite) {
  await pageApres(admin.agent, await admin.agent.post('/commandes/createOrUpdate').type('form')
    .send({ id_client: client.id, quantite, prix_unitaire: 350, date_commande: aujourdhui(), telephone: '90000000' }));
  return Commande.findOne({ order: [['id', 'DESC']] });
}
const bonDe = c => BonEnlevement.findOne({ where: { origine_type: 'commande', origine_id: c.id } });
const imprimer = (agent, ids, bonus = {}) => agent.post('/commandes/tournee').type('form').send({
  ids, livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE',
  ...Object.fromEntries(Object.entries(bonus).map(([id, b]) => [`bonus_${id}`, b])),
});
const physique = async () => (await stockEau.calculerStocks()).physique;

describe('création de la feuille : droits et bonus par ligne', () => {
  test('caissier : création refusée (il réimprime seulement) ; page sans bouton ni cases ni champ bonus', async () => {
    const c = await commande(ali, 100);
    const refus = await caissier.agent.post('/commandes/tournee').type('form')
      .send({ ids: [c.id], livreur: 'Issa', immatriculation: 'AB', [`bonus_${c.id}`]: 0 });
    expect(refus.headers.location).toBe('/');
    expect(await Tournee.count()).toBe(0);

    const vue = (await caissier.agent.get('/commandes/jour')).text;
    expect(vue).not.toContain('id="btnFeuilleTournee"');
    expect(vue).toMatch(new RegExp(`value="${c.id}" disabled`));
    expect(vue).not.toContain('class="form-control bonus-commande"');

    const vueAdmin = (await admin.agent.get('/commandes/jour')).text;
    expect(vueAdmin).toContain('id="btnFeuilleTournee"');
    expect(vueAdmin).toContain(`data-commande="${c.id}" data-max="9"`);
  });

  test('bonus obligatoire à partir de 50 sachets, plafonné, jamais pour « Anonyme » ni en dessous de 50', async () => {
    const c = await commande(ali, 100);
    const petite = await commande(halima, 40);
    const anon = await commande(anonyme, 100);
    expect(await texte(admin.agent, await imprimer(admin.agent, [c.id]))).toContain('Saisissez le bonus (0 s’il n’y en a pas)');
    expect(await texte(admin.agent, await imprimer(admin.agent, [c.id], { [c.id]: 10 }))).toContain('au plus 9 pour 100 sachets');
    expect(await texte(admin.agent, await imprimer(admin.agent, [c.id], { [c.id]: -1 }))).toContain('nombre entier');
    expect(await texte(admin.agent, await imprimer(admin.agent, [petite.id], { [petite.id]: 2 }))).toContain('Pas de bonus en dessous de 50 sachets');
    expect(await texte(admin.agent, await imprimer(admin.agent, [anon.id], { [anon.id]: 2 }))).toContain('Pas de bonus pour le client « Anonyme »');
    expect(await Tournee.count()).toBe(0);
    expect((await bonDe(c)).bonus).toBe(0);

    // Page : pas de champ pour la petite commande ni pour « Anonyme »
    const vue = (await admin.agent.get('/commandes/jour')).text;
    expect(vue).not.toContain(`data-commande="${petite.id}" data-max`);
    expect(vue).not.toContain(`data-commande="${anon.id}" data-max`);
  });

  test('gestionnaire : feuille créée avec bonus ; le bon porte quantité + bonus ; feuille « Bonus offert » et « À charger »', async () => {
    const c = await commande(ali, 100);
    const petite = await commande(halima, 40);
    const res = await imprimer(gestionnaire.agent, [c.id, petite.id], { [c.id]: 6 });
    expect(res.status).toBe(302);
    const t = await Tournee.findOne();
    const lignes = await TourneeLigne.findAll({ where: { id_tournee: t.id }, order: [['id', 'ASC']] });
    expect(lignes.map(l => [l.quantite_prevue, l.bonus])).toEqual([[100, 6], [40, 0]]);
    expect(await bonDe(c)).toMatchObject({ quantite_due: 106, bonus: 6 });
    expect(tournees.totaux(await tournees.trouverTournee(t.code))).toMatchObject({ prevu: 146, bonus: 6 });

    const feuille = (await caissier.agent.get(res.headers.location)).text; // le caissier réimprime
    expect(feuille).toContain('Bonus offert');
    expect(feuille).toContain('À charger');
    expect(feuille).toMatch(/Boutique Ali[\s\S]*?100<\/td>[\s\S]*?6<\/td>[\s\S]*?106/);
    expect(feuille).toMatch(/Total \(2 clients\)[\s\S]*?140[\s\S]*?6[\s\S]*?146/);
    expect(feuille).toMatch(/49[\s  ]000/); // montant : (100 + 40) × 350, bonus non payé

    // Commande sur une feuille : plus de champ bonus
    expect((await admin.agent.get('/commandes/jour')).text).not.toContain(`data-commande="${c.id}" data-max`);
  });

  test('annulation de la feuille : le bonus quitte le bon et peut être redonné', async () => {
    const c = await commande(ali, 100);
    await imprimer(admin.agent, [c.id], { [c.id]: 5 });
    const t = await Tournee.findOne();
    await tournees.annulerTournee({ id_tournee: t.id, motif: 'erreur', id_user: admin.user.id });
    expect(await bonDe(c)).toMatchObject({ quantite_due: 100, bonus: 0 });
    await imprimer(admin.agent, [c.id], { [c.id]: 3 });
    expect(await bonDe(c)).toMatchObject({ quantite_due: 103, bonus: 3 });
  });

  test('une seule fois par commande : bonus déjà porté par le bon → refusé (0 accepté)', async () => {
    const c = await commande(ali, 100);
    const bon = await bonDe(c);
    await stockEau.ajusterBonus(bon.id, 4); // bonus déjà donné
    await expect(tournees.creerTournee({ type: 'commande', ids_bons: [bon.id], livreur: 'Issa', id_user: admin.user.id, bonus: { [bon.id]: 2 } }))
      .rejects.toThrow('le bonus de cette commande a déjà été donné');
    const t = await tournees.creerTournee({ type: 'commande', ids_bons: [bon.id], livreur: 'Issa', id_user: admin.user.id, bonus: {} });
    expect(t.lignes[0].bonus).toBe(0);
  });
});

describe('départ, retour et validation', () => {
  async function feuilleAvecBonus() {
    const c = await commande(ali, 100);
    const h = await commande(halima, 60);
    await imprimer(admin.agent, [c.id, h.id], { [c.id]: 6, [h.id]: 0 });
    const t = await tournees.trouverTournee((await Tournee.findOne()).code);
    const ligne = cmd => t.lignes.find(l => l.bon.origine_id === cmd.id);
    return { c, h, t, ligne };
  }

  test('départ : par défaut toute la ligne, bonus compris ; quantité sans le bonus refusée', async () => {
    const { t, c, ligne } = await feuilleAvecBonus();
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [ligne(c).id]: 100 }, id_user: admin.user.id }))
      .rejects.toThrow('chargez toute la ligne (106 sachets, dont 6 de bonus) ou 0');
    const avant = await physique();
    const { tournee } = await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    expect(tournee.lignes.find(l => l.id === ligne(c).id).quantite_chargee).toBe(106);
    expect(await physique()).toBe(avant - 166);
    expect((await bonDe(c)).statut).toBe('solde');
  });

  test('ligne laissée à l’usine (0) : son bonus quitte le bon', async () => {
    const { t, c, h, ligne } = await feuilleAvecBonus();
    await tournees.depart({ id_tournee: t.id, quantites: { [ligne(c).id]: 0 }, id_user: admin.user.id });
    expect(await bonDe(c)).toMatchObject({ quantite_due: 100, bonus: 0, statut: 'ouvert' });
    expect((await bonDe(h)).statut).toBe('solde');
  });

  test('tout livré puis validation : le client paie la quantité, le bonus est noté sur la vente', async () => {
    const { t, c, h, ligne } = await feuilleAvecBonus();
    await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    await expect(tournees.retour({ id_tournee: t.id, ramenes: { [ligne(c).id]: 6, [ligne(h).id]: 0 }, id_user: admin.user.id }))
      .rejects.toThrow('pas de retour partiel pour une commande — 0 si tout est livré, 106 si tout revient');
    await tournees.retour({ id_tournee: t.id, ramenes: { [ligne(c).id]: 0, [ligne(h).id]: 0 }, id_user: admin.user.id });

    const liste = (await admin.agent.get('/commandes/index')).text;
    expect(liste).toContain('dont 6 bonus offert');
    expect(liste).toContain(`data-total="${100 * 350}"`);
    expect(liste).toContain('data-bonus="6"');

    const page = await texte(admin.agent, await admin.agent.post(`/commandes/valider/${c.id}`).type('form')
      .send({ date_paiement: aujourdhui(), montant_recu: 0 }));
    expect(page).toContain('Bonus offert : 6 sachet(s)');
    expect(page).not.toContain('le reste est abandonné');
    expect(await Vente.findOne({ where: { id_client: ali.id } })).toMatchObject({ quantite: 100, bonus: 6, montant: 100 * 350 });
  });

  test('tout revient : stock remis, bonus retiré du bon ; la commande repart avec un nouveau bonus', async () => {
    const { t, c, h, ligne } = await feuilleAvecBonus();
    await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    const avant = await physique();
    await tournees.retour({ id_tournee: t.id, ramenes: { [ligne(c).id]: 106, [ligne(h).id]: 0 }, id_user: admin.user.id });
    expect(await physique()).toBe(avant + 106);
    const bon = await bonDe(c);
    expect(bon).toMatchObject({ bonus: 0, quantite_due: 100, statut: 'ouvert' });
    expect(stockEau.resteBon(bon)).toBe(100);

    await imprimer(admin.agent, [c.id], { [c.id]: 4 });
    const t2 = await Tournee.findOne({ where: { statut: 'preparee' } });
    expect((await TourneeLigne.findOne({ where: { id_tournee: t2.id } })).bonus).toBe(4);
    expect(await bonDe(c)).toMatchObject({ bonus: 4, quantite_due: 104 });
  });
});

describe('application usine et secours web', () => {
  test('détail API : bonus, à charger, tout ou rien ; liste : sachets à charger bonus compris', async () => {
    const c = await commande(ali, 100);
    await imprimer(admin.agent, [c.id], { [c.id]: 6 });
    const t = await Tournee.findOne();
    const usine = await creerUtilisateur('usine');
    const token = (await request(app).post('/api/scan/auth/login').send({ login: usine.login, password: MOT_DE_PASSE })).body.token;
    const d = (await request(app).get(`/api/scan/tournees/${t.code}`).set('Authorization', `Bearer ${token}`)).body.data;
    expect(d.lignes[0]).toMatchObject({ prevu: 100, bonus: 6, a_charger: 106, tout_ou_rien: true });
    expect(d.totaux).toMatchObject({ prevu: 106, bonus: 6 });
    const liste = (await request(app).get('/api/scan/tournees').set('Authorization', `Bearer ${token}`)).body;
    expect(JSON.stringify(liste)).toContain('"sachets":106');
  });

  test('secours web : liste « Tout / Rien » au départ, « Tout livré / Tout revenu » au retour', async () => {
    const c = await commande(ali, 100);
    await imprimer(admin.agent, [c.id], { [c.id]: 6 });
    const t = await Tournee.findOne();
    const ligne = await TourneeLigne.findOne({ where: { id_tournee: t.id } });
    let html = (await gestionnaire.agent.get(`/tournees/${t.id}`)).text;
    expect(html).toContain(`<select class="form-select form-select-sm" name="quantites[l${ligne.id}]"`);
    expect(html).toContain('Tout : 106');
    expect(html).toContain('+ 6 bonus');
    await texte(gestionnaire.agent, await gestionnaire.agent.post(`/tournees/${t.id}/depart`).type('form').send({ [`quantites[l${ligne.id}]`]: 106 }));
    html = (await gestionnaire.agent.get(`/tournees/${t.id}`)).text;
    expect(html).toContain('Tout livré (0)');
    expect(html).toContain('Tout revenu (106)');
  });
});
