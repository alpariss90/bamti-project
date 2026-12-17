// Numéro du client (son id dans la base, décision du 2026-12-17) : affiché dans la liste des clients,
// donné au client à sa création, et tapé à la caisse pour le retrouver (pages de vente).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');

let admin;
let caissier;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme' });
  client = await creerClient({ nom: 'Moussa', prenom: 'Ali' });
});

afterAll(fermer);

test('la création d\'un client affiche son numéro', async () => {
  const res = await admin.agent.post('/personnes/createOrUpdate').type('form').send({ nom: 'Issa', prenom: 'Hawa' });
  const cree = await db.Client.findOne({ where: { nom: 'Issa' } });
  const page = await pageApres(admin.agent, res);
  expect(page.text).toContain(`Client créé : n° ${cree.id} (à donner au client).`);
});

test('la liste des clients montre le vrai numéro (pas le rang de la ligne)', async () => {
  // Trou dans les numéros : le rang de la ligne ne correspond plus à l'id
  await db.Client.update({ deletedAt: new Date(), deletedBy: 'test' }, { where: { id: client.id } });
  const autre = await creerClient({ nom: 'Zakari' });
  const page = await admin.agent.get('/personnes/index');
  expect(page.status).toBe(200);
  expect(page.text).toContain('N° client');
  expect(page.text).toMatch(new RegExp(`<th scope="row">${autre.id}</th>`));
  expect(page.text).not.toMatch(/<th scope="row">2<\/th>/);
});

test.each([
  ['admin', '/ventes/index'],
  ['caissier', '/ventes/index/caissier'],
])('page de vente (%s) : le numéro précède le nom du client', async (profil, url) => {
  const qui = profil === 'admin' ? admin : caissier;
  const page = await qui.agent.get(url);
  expect(page.status).toBe(200);
  expect(page.text).toContain(`<option value="${client.id}" data-numero="${client.id}">${client.id} — Moussa Ali</option>`);
});
