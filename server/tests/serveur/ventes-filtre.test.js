// Filtre des ventes (/ventes/filtre) : le caissier ne voit que ses propres ventes (demande du 2026-12-09) ;
// l'admin et le gestionnaire voient tous les utilisateurs (droit « ventes.filtre_tous »).
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');

const { Vente } = db;

let client;
beforeEach(async () => {
  await viderBase();
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
});
afterAll(fermer);

const vendre = (user, quantite) => Vente.create({
  type_vente: 'usine', quantite, prix_unitaire: 25, montant: quantite * 25, id_client: client.id,
  type_paiement: 'total', date_vente: aujourdhui(), user: user.id,
});
const [a, m, j] = aujourdhui().split('-');
const jourFR = `${j}/${m}/${a}`;
const filtrer = (agent, id_user) => agent.get('/ventes/filtre')
  .query({ date_debut: jourFR, date_fin: jourFR, id_client: 'tous', type_vente: 'tous', id_user });

test('le caissier : seulement lui dans le select, et seulement ses ventes même avec un autre id_user dans l’URL', async () => {
  const caissier = await connecterWeb('caissier');
  const autre = await connecterWeb('caissier');
  await vendre(caissier.user, 111);
  await vendre(autre.user, 777);

  const vide = (await caissier.agent.get('/ventes/filtre')).text;
  expect(vide).not.toContain('Tous les utilisateurs');
  expect(vide).not.toContain(`value="${autre.user.id}"`);

  for (const id of ['tous', String(autre.user.id)]) {
    const html = (await filtrer(caissier.agent, id)).text;
    expect(html).toContain('>111<');
    expect(html).not.toContain('>777<');
    expect(html).not.toContain('Tous les utilisateurs');
  }
});

test('le gestionnaire : tous les utilisateurs et toutes les ventes', async () => {
  const gestionnaire = await connecterWeb('gestionnaire');
  const caissier = await connecterWeb('caissier');
  await vendre(caissier.user, 111);
  await vendre(gestionnaire.user, 777);

  const html = (await filtrer(gestionnaire.agent, 'tous')).text;
  expect(html).toContain('Tous les utilisateurs');
  expect(html).toContain('>111<');
  expect(html).toContain('>777<');
});
