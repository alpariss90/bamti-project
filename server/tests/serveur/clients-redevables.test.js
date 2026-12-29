// Crédit bloqué pour les redevables, fonctionnalité 1 (2026-12-28) : liste des numéros des clients qui doivent encore
// de l'argent (services/clientsRedevables.js), envoyée à l'application revendeur avec « Ma journée »
// (GET /api/mobile/journee) et dans la réponse des envois (POST /api/mobile/sync). Jamais de montant.
const crypto = require('crypto');
const { viderBase, connecterWeb, connecterMobile, creerClient, request, app, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');
const { idsRedevables } = require('../../services/clientsRedevables');

const { Vente, Paiement, VenteTmp, PaiementTmp, ClientTmp, ClientClientTmp, ChargementRevendeur, StockSachetEntree } = db;

const uuid = () => crypto.randomUUID();
const JOUR = aujourdhui();
const HIER = ajouterJours(JOUR, -1);

let mobile;
let gestionnaire;
let usine;
let anonyme;
let clients; // a, b, c… (clients officiels)

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  anonyme = await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  clients = {};
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) clients[k] = await creerClient({ nom: `Client ${k}` });
  mobile = await connecterMobile({ nom: 'Ali Moussa' });
  gestionnaire = await connecterWeb('gestionnaire');
  usine = await connecterWeb('usine');
  await StockSachetEntree.create({ quantite: 5000, date_production: JOUR, observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Vente officielle (caisse) de q sachets à 350 F, avec un paiement de « paye » F
async function venteCaisse(client, { q = 100, paiement = 'echellonner', paye = 0, date = HIER } = {}) {
  const v = await Vente.create({ type_vente: 'usine', quantite: q, bonus: 0, prix_unitaire: 350, montant: q * 350,
    type_paiement: paiement, date_vente: date, id_client: client.id, user: gestionnaire.user.id, bonus_origine: 'vente' });
  await Paiement.create({ id_vente: v.id, montant: paye, date, id_user: gestionnaire.user.id });
  return v;
}

// Vente reçue d'un téléphone, pas encore validée
async function venteTelephone(idClient, { q = 10, paiement = 'echellonner', paye = 0, sync = false, idOfficielle = null } = {}) {
  // Un client officiel existe aussi dans clients_tmp avec le même numéro (comme sur le serveur réel)
  await ClientTmp.findOrCreate({ where: { id: idClient }, defaults: { id: idClient, uuid: uuid(), nom: 'Copie', prenom: 'Client' } });
  const v = await VenteTmp.create({ uuid: uuid(), type_vente: 'livrer', quantite: q, type_paiement: paiement, montant: q * 350,
    prix_unitaire: 350, date_vente: JOUR, id_client: idClient, user: mobile.user.id, is_sync: sync, id_vente_officielle: idOfficielle });
  if (paye) await PaiementTmp.create({ uuid: uuid(), id_vente: v.id, montant: paye, date: JOUR, is_sync: false });
  return v;
}

describe('liste des clients redevables', () => {
  test('ventes officielles : reste ≥ 1 F seulement, une vente « total » ne doit rien, jamais Anonyme', async () => {
    await venteCaisse(clients.a, { paiement: 'total', paye: 35000 }); // payée
    await venteCaisse(clients.b, { paye: 20000 }); // reste 15 000 → redevable
    await venteCaisse(clients.c, { paye: 35000 }); // échelonnée, tout payé
    await venteCaisse(clients.d, { paiement: 'total', paye: 0 }); // « total » : ne doit rien (comme la page Redevables)
    await venteCaisse(clients.e, { paye: 34999 }); // reste 1 F → redevable
    await venteCaisse(anonyme, { paye: 0 }); // Anonyme : jamais dans la liste
    expect(await idsRedevables()).toEqual([clients.b.id, clients.e.id]);
  });

  test('un client qui a fini de payer en plusieurs fois sort de la liste', async () => {
    const v = await venteCaisse(clients.b, { paye: 10000 });
    expect(await idsRedevables()).toEqual([clients.b.id]);
    await Paiement.create({ id_vente: v.id, montant: 25000, date: JOUR, id_user: gestionnaire.user.id });
    expect(await idsRedevables()).toEqual([]);
  });

  test('ventes des téléphones pas encore validées, clients du téléphone (provisoire ou déjà relié)', async () => {
    await venteTelephone(clients.a.id, { paye: 1000 }); // client officiel, crédit → redevable
    await venteTelephone(clients.b.id, { paye: 3500 }); // tout payé
    await venteTelephone(clients.c.id, { paiement: 'total', paye: 3500 }); // total
    const nouveau = await ClientTmp.create({ id: 10001, uuid: uuid(), nom: 'Nouveau', prenom: 'Client' });
    await venteTelephone(nouveau.id); // client provisoire, pas payé → son numéro provisoire
    const relie = await ClientTmp.create({ id: 10002, uuid: uuid(), nom: 'Relié', prenom: 'Client' });
    await ClientClientTmp.create({ id_client_tmp: relie.id, id_client: clients.f.id });
    await venteTelephone(relie.id); // client du téléphone déjà validé → numéro officiel
    expect(await idsRedevables()).toEqual([clients.a.id, clients.f.id, 10001]);
  });

  test('vente déjà validée : les versements reçus par le revendeur et pas encore validés comptent', async () => {
    const v = await venteCaisse(clients.g, { paye: 0, date: JOUR }); // vente officielle d'un revendeur : 35 000 dus
    const vt = await venteTelephone(clients.g.id, { q: 100, sync: true, idOfficielle: v.id });
    await PaiementTmp.create({ uuid: uuid(), id_vente: vt.id, montant: 20000, date: JOUR, is_sync: false });
    expect(await idsRedevables()).toEqual([clients.g.id]); // reste 15 000
    await PaiementTmp.create({ uuid: uuid(), id_vente: vt.id, montant: 15000, date: JOUR, is_sync: false });
    expect(await idsRedevables()).toEqual([]); // tout payé au revendeur
  });
});

describe('envoi au téléphone', () => {
  const etat = async () => (await request(app).get('/api/mobile/journee').set('Authorization', `Bearer ${mobile.token}`)).body.data;
  const sync = corps => request(app).post('/api/mobile/sync').set('Authorization', `Bearer ${mobile.token}`)
    .send({ clients: [], ventes: [], paiements: [], ...corps });

  test('« Ma journée » donne les numéros, sans aucun montant', async () => {
    await venteCaisse(clients.b, { paye: 20000 });
    const e = await etat();
    expect(e.clients_redevables).toEqual([clients.b.id]);
    expect(JSON.stringify(e)).not.toContain('15000');
  });

  test('la réponse d’un envoi donne la liste à jour, avec le crédit qui vient d’être reçu', async () => {
    // Journée chargée pour que la vente soit acceptée
    await request(app).post('/api/mobile/journee/demande').set('Authorization', `Bearer ${mobile.token}`).send({ quantite: 500, uuid: uuid() });
    const c = await ChargementRevendeur.findOne({ order: [['id', 'DESC']] });
    await jr.valider({ id_chargement: c.id, quantite: 500, bonus: 0, id_user: gestionnaire.user.id });
    await jr.charger({ id_chargement: c.id, id_user: usine.user.id });

    expect((await etat()).clients_redevables).toEqual([]);
    const v = { uuid: uuid(), id_client: clients.c.id, type_vente: 'livrer', quantite: 10, prix_unitaire: 350,
      type_paiement: 'echellonner', date_vente: JOUR, observation: null };
    const res = await sync({ ventes: [v], paiements: [{ uuid: uuid(), vente_uuid: v.uuid, montant: 1000, date: JOUR, observation: null }] });
    expect(res.status).toBe(200);
    expect(res.body.resultats.ventes).toBe(1);
    expect(res.body.clients_redevables).toEqual([clients.c.id]);
  });
});
