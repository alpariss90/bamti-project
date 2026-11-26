// Cartes à code-barres : numéro (12 chiffres + clé), génération, impression en lot, remplacement,
// membres de la famille, droits (cartes client : admin + gestionnaire ; membres : admin seulement).
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const cartes = require('../../services/cartes');

const { Carte, MembreFamille } = db;

let admin;
let gestionnaire;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  gestionnaire = await connecterWeb('gestionnaire');
});

afterAll(fermer);

const imprimer = (agent, type, ids) =>
  agent.post('/cartes/imprimer').type('form').send(`type=${type}&${[].concat(ids).map((id) => `ids=${id}`).join('&')}`);

describe('numéro de carte', () => {
  test('12 chiffres, premier chiffre non nul, clé de Luhn correcte, tous différents', async () => {
    const numeros = new Set();
    for (let i = 0; i < 200; i++) {
      const n = await cartes.genererNumero();
      expect(n).toMatch(/^[1-9]\d{11}$/);
      expect(cartes.numeroValide(n)).toBe(true);
      numeros.add(n);
    }
    expect(numeros.size).toBe(200);
  });

  test('un chiffre mal lu est détecté', () => {
    const bon = '79927398713'.padStart(12, '0');
    expect(cartes.numeroValide(bon)).toBe(true);
    expect(cartes.numeroValide(bon.slice(0, 5) + ((Number(bon[5]) + 1) % 10) + bon.slice(6))).toBe(false);
  });

  test('lecteur QWERTY sur PC AZERTY : symboles reconvertis en chiffres', () => {
    expect(cartes.normaliserNumero('&é"\'(-è_çà&é')).toBe('123456789012');
  });
});

describe('cartes client', () => {
  test('impression d\'un client : carte créée, document de 2 pages au format carte', async () => {
    const client = await creerClient({ nom: 'Abdou', prenom: 'Moussa' });
    const res = await imprimer(admin.agent, 'client', client.id);
    expect(res.status).toBe(200);
    const carte = await Carte.findOne({ where: { id_client: client.id } });
    expect(carte).toMatchObject({ type: 'client', actif: true, id_user: admin.user.id });
    expect(res.text).toContain(carte.numero);
    expect(res.text).toContain('Abdou Moussa');
    expect(res.text).toContain('CARTE CLIENT');
    expect(res.text).toContain('size: 85.6mm 54mm');
    expect((res.text.match(/<section class="face">/g) || []).length).toBe(2);
    expect(res.text).toMatch(/<svg[^>]*preserveAspectRatio="none"/);
  });

  test('réimprimer ne crée pas de nouvelle carte (même numéro)', async () => {
    const client = await creerClient();
    await imprimer(admin.agent, 'client', client.id);
    const premiere = await Carte.findOne();
    await imprimer(gestionnaire.agent, 'client', client.id);
    expect(await Carte.count()).toBe(1);
    expect((await Carte.findOne()).numero).toBe(premiere.numero);
  });

  test('impression en lot : un seul document, 2 pages par carte, numéros tous différents', async () => {
    const clients = await Promise.all([creerClient(), creerClient(), creerClient()]);
    const res = await imprimer(gestionnaire.agent, 'client', clients.map((c) => c.id));
    expect(res.status).toBe(200);
    expect((res.text.match(/<section class="face">/g) || []).length).toBe(6);
    const numeros = (await Carte.findAll()).map((c) => c.numero);
    expect(new Set(numeros).size).toBe(3);
  });

  test('aucun client choisi : retour à la liste sans rien créer', async () => {
    const res = await admin.agent.post('/cartes/imprimer').type('form').send({ type: 'client' });
    expect(res.headers.location).toBe('/personnes/index');
    expect(await Carte.count()).toBe(0);
  });

  test('client supprimé : pas de carte', async () => {
    const client = await creerClient({ deletedAt: new Date(), deletedBy: 'test' });
    await imprimer(admin.agent, 'client', client.id);
    expect(await Carte.count()).toBe(0);
  });

  test('la liste des clients montre le numéro de carte', async () => {
    const client = await creerClient();
    await imprimer(admin.agent, 'client', client.id);
    const carte = await Carte.findOne();
    const page = await admin.agent.get('/personnes/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain(carte.numero);
    expect(page.text).toContain('Imprimer les cartes sélectionnées');
  });

  test.each(['caissier', 'visualisation', 'magasinier'])('profil %s : pas d\'accès aux cartes', async (profil) => {
    const { agent } = await connecterWeb(profil);
    const client = await creerClient();
    const res = await imprimer(agent, 'client', client.id);
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await Carte.count()).toBe(0);
  });
});

describe('remplacement (carte perdue)', () => {
  test('ancienne désactivée, nouvelle carte avec un autre numéro et le solde repris', async () => {
    const client = await creerClient();
    await imprimer(admin.agent, 'client', client.id);
    const ancienne = await Carte.findOne();
    await ancienne.update({ solde_sachets: 600 });

    await admin.agent.post('/cartes/remplacer').type('form').send({ type: 'client', id: client.id, motif: 'perdue au marché' });
    await ancienne.reload();
    const nouvelle = await Carte.findOne({ where: { id_client: client.id, actif: true } });
    expect(nouvelle.numero).not.toBe(ancienne.numero);
    expect(nouvelle.solde_sachets).toBe(600);
    expect(ancienne).toMatchObject({ actif: false, remplacee_par: nouvelle.id, solde_sachets: 0, motif_desactivation: 'perdue au marché' });
  });

  test('motif obligatoire', async () => {
    const client = await creerClient();
    await imprimer(admin.agent, 'client', client.id);
    await admin.agent.post('/cartes/remplacer').type('form').send({ type: 'client', id: client.id, motif: ' ' });
    expect(await Carte.count()).toBe(1);
    expect((await Carte.findOne()).actif).toBe(true);
  });

  test('sans carte : rien à remplacer', async () => {
    const client = await creerClient();
    await admin.agent.post('/cartes/remplacer').type('form').send({ type: 'client', id: client.id, motif: 'perdue' });
    expect(await Carte.count()).toBe(0);
  });
});

describe('membres de la famille', () => {
  test('l\'admin ajoute un membre puis imprime sa carte famille', async () => {
    await admin.agent.post('/membres/createOrUpdate').type('form').send({ nom: 'Issoufou', prenom: 'Aïcha', telephone: '90000000' });
    const membre = await MembreFamille.findOne();
    expect(membre).toMatchObject({ nom: 'Issoufou', prenom: 'Aïcha', actif: true });

    const res = await imprimer(admin.agent, 'famille', membre.id);
    expect(res.status).toBe(200);
    expect(res.text).toContain('CARTE FAMILLE');
    expect(res.text).toContain('NOM DU MEMBRE');
    expect(res.text).toContain('Issoufou Aïcha');
    expect((await Carte.findOne()).id_membre).toBe(membre.id);
  });

  test('nom obligatoire', async () => {
    await admin.agent.post('/membres/createOrUpdate').type('form').send({ nom: '  ' });
    expect(await MembreFamille.count()).toBe(0);
  });

  test('désactiver un membre désactive sa carte ; plus d\'impression possible', async () => {
    const membre = await MembreFamille.create({ nom: 'Test' });
    await imprimer(admin.agent, 'famille', membre.id);
    await admin.agent.post(`/membres/activer/${membre.id}`).type('form').send({});
    await membre.reload();
    expect(membre.actif).toBe(false);
    expect((await Carte.findOne()).actif).toBe(false);
    await imprimer(admin.agent, 'famille', membre.id);
    expect(await Carte.count()).toBe(1);
  });

  test('réactivé : une nouvelle carte (nouveau numéro) à l\'impression suivante', async () => {
    const membre = await MembreFamille.create({ nom: 'Test' });
    await imprimer(admin.agent, 'famille', membre.id);
    await admin.agent.post(`/membres/activer/${membre.id}`).type('form').send({});
    await admin.agent.post(`/membres/activer/${membre.id}`).type('form').send({});
    await imprimer(admin.agent, 'famille', membre.id);
    const toutes = await Carte.findAll({ order: [['id', 'ASC']] });
    expect(toutes).toHaveLength(2);
    expect(toutes[1].numero).not.toBe(toutes[0].numero);
  });

  test('le gestionnaire ne peut ni voir les membres ni imprimer de carte famille', async () => {
    const membre = await MembreFamille.create({ nom: 'Test' });
    expect((await gestionnaire.agent.get('/membres/index')).headers.location).toBe('/dashboard/index');
    const res = await imprimer(gestionnaire.agent, 'famille', membre.id);
    expect(res.headers.location).toBe('/dashboard/index');
    expect(await Carte.count()).toBe(0);
  });

  test('un numéro de carte est unique entre clients et membres', async () => {
    const client = await creerClient();
    const membre = await MembreFamille.create({ nom: 'Test' });
    await imprimer(admin.agent, 'client', client.id);
    await imprimer(admin.agent, 'famille', membre.id);
    const numeros = (await Carte.findAll()).map((c) => c.numero);
    expect(new Set(numeros).size).toBe(2);
  });
});
