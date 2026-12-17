// Étape 2, fonctionnalité 2 : API revendeurs de l'application de scan (/api/scan/revendeurs) — liste du jour
// (à charger, chargés, retours à faire y compris d'hier), chargement par le numéro du bon, préparation et
// enregistrement du retour du soir (dette, manque de bonus, anomalie, stock remis, bon clôturé), droits.
const { viderBase, creerUtilisateur, connecterMobile, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { JourneeRevendeur, ChargementRevendeur, RetourRevendeur, BonEnlevement, VenteTmp, ClientTmp, StockSachetEntree } = db;

let usine;
let gestionnaire;
let revendeur;
let clientTel;

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token };
}

const api = (methode, chemin, token, corps) => {
  const r = request(app)[methode](`/api/scan${chemin}`).set('Authorization', `Bearer ${token}`);
  return corps ? r.send(corps) : r;
};

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  usine = await connecterScan('usine');
  gestionnaire = await connecterScan('gestionnaire');
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  clientTel = await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const physique = async () => (await stockEau.calculerStocks()).physique;

// Demande validée (1 000 + 40 de bonus) : renvoie le chargement et le code de son bon
async function demandeValidee() {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
  await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.user.id });
  await chargement.reload();
  const bon = await BonEnlevement.findByPk(chargement.id_bon);
  return { chargement, code: bon.code };
}

async function vendre(quantite) {
  await VenteTmp.create({ type_vente: 'livrer', quantite, type_paiement: 'echellonner', montant: quantite * 350, prix_unitaire: 350, date_vente: aujourdhui(), id_client: clientTel.id, user: revendeur.id });
}

// Journée chargée, ventes, clôturée par le revendeur
async function journeeCloturee({ vendu = 500 } = {}) {
  const { chargement, code } = await demandeValidee();
  await jr.charger({ code, id_user: usine.user.id });
  if (vendu) await vendre(vendu);
  await jr.cloturer({ id_revendeur: revendeur.id, id_user: revendeur.id });
  return { journee: await JourneeRevendeur.findOne(), chargement: await chargement.reload() };
}

describe('liste du jour', () => {
  test('à charger (avec le numéro du bon), puis chargé avec le reste à vendre', async () => {
    const { code } = await demandeValidee();
    let res = await api('get', '/revendeurs', usine.token);
    expect(res.status).toBe(200);
    expect(res.body.a_charger).toHaveLength(1);
    expect(res.body.a_charger[0]).toMatchObject({ revendeur: 'Ali Moussa', quantite: 1000, bonus: 40, total: 1040, code });
    expect(res.body.charges).toHaveLength(0);

    await jr.charger({ code, id_user: usine.user.id });
    await vendre(300);
    res = await api('get', '/revendeurs', usine.token);
    expect(res.body.a_charger).toHaveLength(0);
    expect(res.body.charges[0]).toMatchObject({ revendeur: 'Ali Moussa', charge: 1000, bonus: 40, vendu: 300, reste_a_vendre: 700 });
    expect(res.body.retours_a_faire).toHaveLength(0);
  });

  test('demande pas encore validée : absente de la liste', async () => {
    await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    const res = await api('get', '/revendeurs', usine.token);
    expect(res.body.a_charger).toHaveLength(0);
  });

  test('retours à faire, y compris celui d\'hier', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    const autre = await creerUtilisateur('revendeur', { nom: 'Issa Hier' });
    await JourneeRevendeur.create({ id_user: autre.id, date_journee: hier, statut: 'cloturee', cloture_par: 'revendeur', date_cloture: new Date() });
    await journeeCloturee();
    const res = await api('get', '/revendeurs', usine.token);
    expect(res.body.retours_a_faire.map(r => r.revendeur)).toEqual(['Issa Hier', 'Ali Moussa']);
    expect(res.body.charges).toHaveLength(0);
  });
});

describe('chargement par le numéro du bon', () => {
  test('stock en baisse, ventes ouvertes pour le revendeur', async () => {
    const { code } = await demandeValidee();
    const res = await api('post', '/revendeurs/charger', usine.token, { code });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('Ali Moussa');
    expect(res.body.data).toMatchObject({ quantite: 1000, bonus: 40, total: 1040, statut: 'chargee' });
    expect(await physique()).toBe(5000 - 1040);
    expect((await jr.etat(revendeur.id)).resteAVendre).toBe(1000);
  });

  test('second envoi refusé, stock sorti une seule fois', async () => {
    const { code } = await demandeValidee();
    await api('post', '/revendeurs/charger', usine.token, { code });
    const res = await api('post', '/revendeurs/charger', usine.token, { code });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('déjà été fait');
    expect(await physique()).toBe(5000 - 1040);
  });

  test('numéro inconnu ou vide : refusé', async () => {
    expect((await api('post', '/revendeurs/charger', usine.token, { code: 'ZZZZZZ' })).status).toBe(400);
    expect((await api('post', '/revendeurs/charger', usine.token, {})).status).toBe(400);
  });

  test('bon d\'une vente (pas d\'un revendeur) : refusé', async () => {
    const client = await db.Client.create({ nom: 'Moussa', prenom: 'Ali', telephone: '96112233' });
    const bon = await stockEau.creerBon({ origine_type: 'vente', origine_id: 12, id_client: client.id, beneficiaire: 'Moussa Ali', quantite: 100, id_user: usine.user.id });
    const res = await api('post', '/revendeurs/charger', usine.token, { code: bon.code });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Bon de revendeur introuvable');
  });

  test('demande annulée après validation : refusée', async () => {
    const { chargement, code } = await demandeValidee();
    await jr.annuler({ id_chargement: chargement.id, id_user: gestionnaire.user.id, motif: 'test' });
    const res = await api('post', '/revendeurs/charger', usine.token, { code });
    expect(res.status).toBe(400);
    expect(await physique()).toBe(5000);
  });
});

describe('préparation du retour', () => {
  test('chiffres justes, rien de prérempli', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const res = await api('get', `/revendeurs/retour/${journee.id}`, usine.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ revendeur: 'Ali Moussa', charge: 1000, bonus: 40, vendu: 500, doit_ramener: 500, cloture_par: 'revendeur' });
    expect(res.body.data.ramene).toBeUndefined();
    expect(res.body.data.bonus_ramene).toBeUndefined();
  });

  test('journée pas encore clôturée : refusée', async () => {
    const { code } = await demandeValidee();
    await jr.charger({ code, id_user: usine.user.id });
    const journee = await JourneeRevendeur.findOne();
    const res = await api('get', `/revendeurs/retour/${journee.id}`, usine.token);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('pas encore clôturé');
  });

  test('journée introuvable : refusée', async () => {
    expect((await api('get', '/revendeurs/retour/99999', usine.token)).status).toBe(400);
  });
});

describe('enregistrement du retour', () => {
  test('tout est juste : stock remis, bon clôturé, pas de dette', async () => {
    const { journee, chargement } = await journeeCloturee({ vendu: 500 });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('Retour enregistré');
    expect(res.body.data).toMatchObject({ dette: 0, anomalie: false });
    expect((await journee.reload()).statut).toBe('controlee');
    expect(await RetourRevendeur.findOne()).toMatchObject({ ramene: 500, bonus_ramene: 20, dette: 0, id_user: usine.user.id });
    expect((await BonEnlevement.findByPk(chargement.id_bon)).statut).toBe('cloture');
    expect(await physique()).toBe(5000 - 1040 + 520);
  });

  test('manque de sachets : dette', async () => {
    const { journee } = await journeeCloturee({ vendu: 400 });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 500, bonus_ramene: 24, bonus: 'correct' });
    expect(res.body.message).toContain('Dette du revendeur : 100');
    expect(res.body.data.dette).toBe(100);
  });

  test('manque sur le bonus : ajouté à la dette', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 500, bonus_ramene: 10, bonus: 'manque', manque_bonus: 10 });
    expect(res.body.data).toMatchObject({ manque_bonus: 10, dette: 10 });
  });

  test('surplus : anomalie à vérifier', async () => {
    const { journee } = await journeeCloturee({ vendu: 500 });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 530, bonus_ramene: 20, bonus: 'correct' });
    expect(res.body.message).toContain('Anomalie à vérifier');
    expect(res.body.data).toMatchObject({ surplus: 30, dette: 0, anomalie: true });
  });

  test('second envoi refusé', async () => {
    const { journee } = await journeeCloturee();
    await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 500, bonus_ramene: 20, bonus: 'correct' });
    expect(res.status).toBe(400);
    expect(await RetourRevendeur.count()).toBe(1);
    expect((await api('get', `/revendeurs/retour/${journee.id}`, usine.token)).body.message).toContain('déjà été enregistré');
  });

  test('retour d\'hier fait aujourd\'hui', async () => {
    const hier = ajouterJours(aujourdhui(), -1);
    const journee = await JourneeRevendeur.create({ id_user: revendeur.id, date_journee: hier, statut: 'cloturee', cloture_par: 'revendeur', date_cloture: new Date() });
    await ChargementRevendeur.create({ id_journee: journee.id, quantite_demandee: 300, quantite: 300, bonus: 12, statut: 'chargee', id_user_demande: revendeur.id });
    const res = await api('post', `/revendeurs/retour/${journee.id}`, usine.token, { ramene: 300, bonus_ramene: 12, bonus: 'correct' });
    expect(res.status).toBe(200);
    expect((await journee.reload()).statut).toBe('controlee');
  });
});

describe('droits', () => {
  test('le gestionnaire voit la liste mais ne charge pas et ne fait pas de retour', async () => {
    const { code } = await demandeValidee();
    expect((await api('get', '/revendeurs', gestionnaire.token)).status).toBe(200);
    expect((await api('post', '/revendeurs/charger', gestionnaire.token, { code })).status).toBe(403);
    expect(await physique()).toBe(5000);

    await jr.charger({ code, id_user: usine.user.id });
    await jr.cloturer({ id_revendeur: revendeur.id, id_user: revendeur.id });
    const journee = await JourneeRevendeur.findOne();
    expect((await api('get', `/revendeurs/retour/${journee.id}`, gestionnaire.token)).status).toBe(403);
    expect((await api('post', `/revendeurs/retour/${journee.id}`, gestionnaire.token, { ramene: 1000, bonus_ramene: 40, bonus: 'correct' })).status).toBe(403);
    expect(await RetourRevendeur.count()).toBe(0);
  });

  test('un jeton de l\'application revendeur est refusé', async () => {
    const { token } = await connecterMobile();
    expect((await api('get', '/revendeurs', token)).status).toBe(403);
  });

  test('sans jeton : refusé', async () => {
    expect((await request(app).get('/api/scan/revendeurs')).status).toBe(401);
  });
});
