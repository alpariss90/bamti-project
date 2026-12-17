// Correction G1, fonctionnalités 1 et 2 — F2 : page « Envois refusés » (forcer, rejeter, À vérifier). F1 : envois refusés de l'application revendeur gardés côté serveur — une ligne par
// élément (contenu envoyé, dernier motif, nombre d'envois), état renvoyé au téléphone (en_attente / rejetee),
// versements d'une vente refusée ou rejetée, acceptation quand un nouvel envoi passe, compatibilité (erreurs).
const crypto = require('crypto');
const { viderBase, connecterWeb, connecterMobile, creerClient, pageApres, request, app, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { EnvoiRefuse, VenteTmp, PaiementTmp, ChargementRevendeur, StockSachetEntree } = db;

const uuid = () => crypto.randomUUID();
const JOUR = aujourdhui();

let ali;
let gestionnaire;
let usine;
let client;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  ali = await connecterMobile({ nom: 'Ali Moussa' });
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  client = await creerClient({ nom: 'Boutique', prenom: 'Awa' });
  await StockSachetEntree.create({ quantite: 5000, date_production: JOUR, observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

const sync = (ventes = [], paiements = []) => request(app).post('/api/mobile/sync').set('Authorization', `Bearer ${ali.token}`)
  .send({ clients: [], ventes, paiements });
const vente = (quantite = 10, extra = {}) => ({
  uuid: uuid(), id_client: client.id, type_vente: 'usine', quantite, prix_unitaire: 350, type_paiement: 'total', date_vente: JOUR, observation: null, ...extra,
});
const versement = (v, montant) => ({ uuid: uuid(), vente_uuid: v.uuid, montant, date: JOUR, observation: null });

async function charger(quantite = 100) {
  await request(app).post('/api/mobile/journee/demande').set('Authorization', `Bearer ${ali.token}`).send({ quantite, uuid: uuid() });
  const c = await ChargementRevendeur.findOne({ order: [['id', 'DESC']] });
  await jr.valider({ id_chargement: c.id, quantite, bonus: 0, id_user: gestionnaire.user.id });
  await jr.charger({ id_chargement: c.id, id_user: usine.user.id });
}

test('vente refusée : gardée (contenu, motif), état « en_attente » renvoyé ; renvoyée : une seule ligne, envois comptés', async () => {
  const v = vente(10);
  const res = await sync([v], [versement(v, 3500)]);
  expect(res.body.resultats.erreurs[0]).toContain('Chargement pas encore validé'); // anciennes versions : inchangé
  const refusVente = res.body.resultats.refuses.find(r => r.uuid === v.uuid);
  expect(refusVente).toMatchObject({ type: 'vente', statut: 'en_attente' });
  expect(refusVente.motif).toContain('Chargement pas encore validé');
  const ligne = await EnvoiRefuse.findOne({ where: { uuid: v.uuid } });
  expect(ligne).toMatchObject({ id_revendeur: ali.user.id, type: 'vente', statut: 'en_attente', nb_envois: 1 });
  expect(JSON.parse(ligne.contenu)).toMatchObject({ quantite: 10, prix_unitaire: 350, id_client: client.id });
  // Son versement est refusé aussi (vente introuvable), rattaché à la vente
  expect(await EnvoiRefuse.findOne({ where: { type: 'versement' } })).toMatchObject({ vente_uuid: v.uuid, statut: 'en_attente' });

  await sync([v]);
  await sync([v]);
  expect(await EnvoiRefuse.count({ where: { type: 'vente' } })).toBe(1);
  expect((await ligne.reload()).nb_envois).toBe(3);
});

test('rejetée par le gestionnaire : renvoyée « rejetee », rien enregistré ; son versement est rejeté aussi', async () => {
  const v = vente(10);
  await sync([v]);
  await EnvoiRefuse.update({ statut: 'rejetee', motif_decision: 'Doublon', decide_par: gestionnaire.user.id, decide_le: new Date() }, { where: { uuid: v.uuid } });
  await charger(100); // même devenue possible, une vente rejetée n'est pas enregistrée
  const p = versement(v, 3500);
  const res = await sync([v], [p]);
  expect(res.body.resultats.refuses).toEqual(expect.arrayContaining([
    expect.objectContaining({ uuid: v.uuid, statut: 'rejetee', motif_decision: 'Doublon' }),
    expect.objectContaining({ uuid: p.uuid, type: 'versement', statut: 'rejetee' }),
  ]));
  expect(res.body.resultats.erreurs.join(' ')).toContain('rejetée par le gestionnaire (Doublon)');
  expect(await VenteTmp.count()).toBe(0);
  expect(await PaiementTmp.count()).toBe(0);
  expect(await EnvoiRefuse.findOne({ where: { uuid: p.uuid } })).toMatchObject({ statut: 'rejetee', vente_uuid: v.uuid });
});

test('refusée puis acceptée à un nouvel envoi (le chargement est fait entre-temps) : la ligne passe « acceptee »', async () => {
  const v = vente(10);
  await sync([v]);
  await charger(100);
  const res = await sync([v], [versement(v, 3500)]);
  expect(res.body.resultats.acceptes.ventes).toContain(v.uuid);
  expect(res.body.resultats.refuses).toEqual([]);
  expect(await EnvoiRefuse.findOne({ where: { uuid: v.uuid } })).toMatchObject({ statut: 'acceptee', motif_decision: 'Acceptée à un nouvel envoi' });
  expect(await VenteTmp.count()).toBe(1);
});

test('versement refusé seul (dépasse le reste dû) : gardé, la vente acceptée n’est pas concernée', async () => {
  await charger(100);
  const v = vente(10);
  const res = await sync([v], [versement(v, 99999)]);
  expect(res.body.resultats.acceptes.ventes).toContain(v.uuid);
  expect(res.body.resultats.refuses).toHaveLength(1);
  expect(res.body.resultats.refuses[0]).toMatchObject({ type: 'versement', statut: 'en_attente' });
  expect(res.body.resultats.refuses[0].motif).toContain('dépasse le reste à payer');
  expect(await EnvoiRefuse.count({ where: { type: 'vente' } })).toBe(0);
});

// ── Fonctionnalité 2 : page « Envois refusés » ──────────────────────────────────────────────────────────
const web = async (agent, url, donnees = {}) => (await pageApres(agent, await agent.post(url).type('form').send(donnees))).text;
const ligneEnvoi = (html, id) => html.match(new RegExp(`<tr data-envoi="${id}">[\\s\\S]*?</tr>`))[0];

describe('page « Envois refusés »', () => {
  test('reste insuffisant : affiché (contenu, motif, encaissé), forcé → enregistré, téléphone « déjà reçu », admin vérifie', async () => {
    await charger(100);
    const v = vente(150);
    const p = versement(v, 52500);
    await sync([v], [p]);
    const ligne = await EnvoiRefuse.findOne({ where: { uuid: v.uuid } });
    let html = (await gestionnaire.agent.get('/revendeurs/envois-refuses')).text;
    const tr = ligneEnvoi(html, ligne.id);
    expect(tr).toContain('Ali Moussa');
    expect(tr).toContain('Boutique Awa');
    expect(tr).toContain('il ne reste que 100');
    expect(tr).toContain('data-encaisse="52500"');
    expect(tr).toContain(`data-forcer="${ligne.id}"`);

    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/forcer`)).toContain('Envoi accepté (forcé)');
    expect(await ligne.reload()).toMatchObject({ statut: 'acceptee', decide_par: gestionnaire.user.id, motif_decision: 'Forcée par le gestionnaire' });
    const vt = await VenteTmp.findOne({ where: { uuid: v.uuid } });
    expect(vt).toMatchObject({ quantite: 150, user: ali.user.id, id_commande: null });
    expect(vt.observation).toContain('forcée');
    const res = await sync([v], [p]);
    expect(res.body.resultats.acceptes.ventes).toContain(v.uuid);
    expect(res.body.resultats.acceptes.paiements).toContain(p.uuid);
    expect(res.body.resultats.refuses).toEqual([]);

    html = (await (await connecterWeb('admin')).agent.get('/revendeurs/verifier')).text;
    expect(html).toContain(`data-envoi-force="${ligne.id}"`);
    const admin = await connecterWeb('admin');
    expect(await web(admin.agent, `/revendeurs/verifier/envoi/${ligne.id}`, { commentaire: 'Deux téléphones' })).toContain('Envoi forcé vérifié.');
    expect((await ligne.reload()).verifie_par).toBe(admin.user.id);
  });

  test('pas forçable (pas chargé) : pas de bouton, refus serveur ; rejeter : motif obligatoire, versement rejeté aussi', async () => {
    const v = vente(10);
    const p = versement(v, 3500);
    await sync([v], [p]);
    const ligne = await EnvoiRefuse.findOne({ where: { uuid: v.uuid } });
    const tr = ligneEnvoi((await gestionnaire.agent.get('/revendeurs/envois-refuses')).text, ligne.id);
    expect(tr).not.toContain('data-forcer');
    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/forcer`)).toContain('ne peut pas être forcé');
    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/rejeter`, { motif: '' })).toContain('Indiquez pourquoi');
    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/rejeter`, { motif: 'Vente en double' })).toContain('Envoi rejeté');
    expect(await ligne.reload()).toMatchObject({ statut: 'rejetee', motif_decision: 'Vente en double' });
    expect(await EnvoiRefuse.findOne({ where: { uuid: p.uuid } })).toMatchObject({ statut: 'rejetee', motif_decision: 'Vente en double' });
    const html = (await gestionnaire.agent.get('/revendeurs/envois-refuses')).text;
    expect(html).toContain(`data-decision="${ligne.id}"`);
    expect(html).not.toContain(`data-envoi="${ligne.id}"`);
  });

  test('forcer une vente d’une journée clôturée : refusé (il faut rejeter)', async () => {
    await charger(100);
    const v = vente(150);
    await sync([v]);
    await jr.cloturer({ id_revendeur: ali.user.id, date: JOUR, par: 'gestionnaire', id_user: gestionnaire.user.id, commentaire_cloture: 'téléphone perdu' });
    const ligne = await EnvoiRefuse.findOne({ where: { uuid: v.uuid } });
    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/forcer`)).toContain('journée de ce revendeur est clôturée');
    expect(await VenteTmp.count()).toBe(0);
  });

  test('livraison de commande refusée : forçable, enregistrée comme vente normale (commande non touchée)', async () => {
    const v = vente(100, { id_commande: 99, type_vente: 'livrer' });
    const ligne = await EnvoiRefuse.create({
      uuid: v.uuid, id_revendeur: ali.user.id, type: 'vente', contenu: JSON.stringify(v),
      motif: 'cette commande est sur une feuille de tournée : voyez le gestionnaire', premier_envoi: new Date(), dernier_envoi: new Date(),
    });
    expect(await web(gestionnaire.agent, `/revendeurs/envois-refuses/${ligne.id}/forcer`)).toContain('Envoi accepté (forcé)');
    expect(await VenteTmp.findOne({ where: { uuid: v.uuid } })).toMatchObject({ id_commande: null, type_vente: 'livrer', quantite: 100 });
  });

  test('droits : caissier refusé ; lien et pastille pour le gestionnaire', async () => {
    const caissier = await connecterWeb('caissier');
    expect((await caissier.agent.get('/revendeurs/envois-refuses')).status).toBe(302);
    const { construireMenu } = require('../../utils/menu');
    expect(JSON.stringify(construireMenu({ profil: 'gestionnaire', chemin: '/', compteurs: { envoisRefuses: 2 } }))).toContain('/revendeurs/envois-refuses');
    expect(JSON.stringify(construireMenu({ profil: 'caissier', chemin: '/', compteurs: {} }))).not.toContain('/revendeurs/envois-refuses');
  });
});
