// Page Utilisateurs : le profil « revendeur » (controllers/userController.js, views/users/index.ejs).
// Un revendeur se crée depuis la page Revendeurs ; son compte (lié à une fiche) garde le profil « revendeur ».
const { db, viderBase, creerUtilisateur, connecterWeb, pageApres, fermer } = require('../helpers/base');

beforeAll(viderBase);
afterAll(fermer);

let agent;
beforeAll(async () => {
  ({ agent } = await connecterWeb('admin'));
});

const modifier = (user, profil) => agent.post('/users/createOrUpdate').type('form')
  .send({ id: user.id, nom: user.nom, telephone: '90000000', login: user.login, profil });

async function creerRevendeur(profil = 'revendeur') {
  const user = await creerUtilisateur(profil);
  await db.Revendeur.create({ nom: 'Rev', prenom: 'Test', id_user: user.id });
  return user;
}

test('compte lié à une fiche passé en « usine » par erreur : il peut redevenir revendeur', async () => {
  const user = await creerRevendeur('usine');
  const page = await pageApres(agent, await modifier(user, 'revendeur'));
  expect(page.text).toContain('Utilisateur mis à jour avec succès.');
  expect((await db.User.findByPk(user.id)).profil).toBe('revendeur');
});

test('compte lié à une fiche : un autre profil est refusé', async () => {
  const user = await creerRevendeur();
  const page = await pageApres(agent, await modifier(user, 'usine'));
  expect(page.text).toContain('son profil reste « revendeur »');
  expect((await db.User.findByPk(user.id)).profil).toBe('revendeur');
});

test('compte sans fiche : « revendeur » refusé en modification et en création', async () => {
  const user = await creerUtilisateur('caissier');
  let page = await pageApres(agent, await modifier(user, 'revendeur'));
  expect(page.text).toContain('Un revendeur se crée depuis la page Revendeurs.');
  expect((await db.User.findByPk(user.id)).profil).toBe('caissier');

  const login = `nouveau_${Date.now()}`;
  page = await pageApres(agent, await agent.post('/users/createOrUpdate').type('form')
    .send({ nom: 'Nouveau', telephone: '90000001', login, profil: 'revendeur' }));
  expect(page.text).toContain('Un revendeur se crée depuis la page Revendeurs.');
  expect(await db.User.findOne({ where: { login } })).toBeNull();
});

test('la liste marque les comptes revendeurs et ne contient pas les mots de passe', async () => {
  const user = await creerRevendeur();
  const res = await agent.get('/users/index');
  expect(res.status).toBe(200);
  expect(res.text).toContain('id="optionRevendeur"');
  expect(res.text).toMatch(new RegExp(`"id":${user.id},[^}]*"revendeurLie":true`));
  expect(res.text).not.toContain('"password"');
});
