// Étape 2, fonctionnalité 4 : changement du mot de passe depuis l'application « BAMTI Usine »
// (POST /api/scan/auth/change-password) — en ligne, vaut pour le compte entier (application et web).
const { viderBase, creerUtilisateur, connecterMobile, request, app, MOT_DE_PASSE, fermer } = require('../helpers/base');

let usine;

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token };
}

const changer = (token, corps) => request(app).post('/api/scan/auth/change-password').set('Authorization', `Bearer ${token}`).send(corps);
const seConnecter = (login, password) => request(app).post('/api/scan/auth/login').send({ login, password });

beforeEach(async () => {
  await viderBase();
  usine = await connecterScan('usine');
});

afterAll(fermer);

test('changé : le nouveau mot de passe sert à la connexion de l\'application et du web, l\'ancien plus', async () => {
  const res = await changer(usine.token, { current_password: MOT_DE_PASSE, new_password: 'nouveau2026' });
  expect(res.status).toBe(200);
  expect(res.body.message).toContain('Mot de passe changé');

  expect((await seConnecter(usine.user.login, 'nouveau2026')).status).toBe(200);
  expect((await seConnecter(usine.user.login, MOT_DE_PASSE)).status).toBe(401);

  const web = await request(app).post('/login').type('form').send({ login: usine.user.login, password: 'nouveau2026' });
  expect(web.headers.location).toBe('/'); // connexion web réussie
  const ancien = await request(app).post('/login').type('form').send({ login: usine.user.login, password: MOT_DE_PASSE });
  expect(ancien.headers.location).toBe('/login');
});

test('mot de passe actuel faux : refusé (400, la session reste ouverte)', async () => {
  const res = await changer(usine.token, { current_password: 'faux', new_password: 'nouveau2026' });
  expect(res.status).toBe(400);
  expect(res.body.message).toContain('actuel incorrect');
  expect((await seConnecter(usine.user.login, MOT_DE_PASSE)).status).toBe(200);
});

test('champs manquants, trop court, identique à l\'actuel : refusé', async () => {
  expect((await changer(usine.token, { current_password: MOT_DE_PASSE })).status).toBe(400);
  expect((await changer(usine.token, { current_password: MOT_DE_PASSE, new_password: 'abc' })).status).toBe(400);
  expect((await changer(usine.token, { current_password: MOT_DE_PASSE, new_password: MOT_DE_PASSE })).status).toBe(400);
});

test('le gestionnaire peut changer le sien', async () => {
  const g = await connecterScan('gestionnaire');
  expect((await changer(g.token, { current_password: MOT_DE_PASSE, new_password: 'nouveau2026' })).status).toBe(200);
});

test('sans jeton ou avec un jeton de l\'application revendeur : refusé', async () => {
  expect((await request(app).post('/api/scan/auth/change-password').send({ current_password: MOT_DE_PASSE, new_password: 'nouveau2026' })).status).toBe(401);
  const { token } = await connecterMobile();
  expect((await changer(token, { current_password: MOT_DE_PASSE, new_password: 'nouveau2026' })).status).toBe(403);
});
