// Tableau de bord réservé au profil visualisation (décision du 2026-12-10) : les autres profils sont renvoyés
// à l'accueil, qui affiche le message « Accès refusé » ; le lien du menu n'apparaît que pour visualisation.
const { viderBase, connecterWeb, pageApres, fermer } = require('../helpers/base');
const { construireMenu } = require('../../utils/menu');

beforeAll(viderBase);
afterAll(fermer);

const maintenant = new Date();
const adresse = `/dashboard/index/${maintenant.getMonth() + 1}/${maintenant.getFullYear()}`;

test.each(['admin', 'gestionnaire', 'caissier', 'magasinier', 'usine'])(
  '%s : refusé, renvoyé à l’accueil avec le message, pas de lien dans le menu', async (profil) => {
    const { agent } = await connecterWeb(profil);
    const res = await agent.get(adresse);
    expect(res.headers.location).toBe('/');
    expect((await pageApres(agent, res)).text).toContain('Accès refusé');
    expect(JSON.stringify(construireMenu({ profil, chemin: '/', compteurs: {} }))).not.toContain('/dashboard');
  });

test('visualisation : le lien du tableau de bord est dans son menu', () => {
  expect(JSON.stringify(construireMenu({ profil: 'visualisation', chemin: '/', compteurs: {}, ctx: { mois: 12, annee: 2026 } }))).toContain('/dashboard/index/12/2026');
});
