// Paie → Salaires de base (/montant_personnel/index) : le tableau affiche le profil du personnel (choisi à l'ajout
// du personnel), « - » s'il n'en a pas. Demande de l'utilisateur du 2026-11-30.
const { viderBase, connecterWeb, db, fermer } = require('../helpers/base');

const { Personnel, Profil } = db;

let admin;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
});

afterAll(fermer);

test('colonne « Profil » : libellé du profil, ou « - » sans profil', async () => {
  const chauffeur = await Profil.create({ libelle: 'Chauffeur' });
  const avec = await Personnel.create({ nom: 'Issa', prenom: 'Ali', telephone: '90000001', id_profil: chauffeur.id, etat: true });
  const sans = await Personnel.create({ nom: 'Moussa', prenom: 'Awa', telephone: '90000002', etat: true });

  const res = await admin.agent.get('/montant_personnel/index');
  expect(res.status).toBe(200);
  expect(res.text).toContain('<th>Profil</th>');
  expect(res.text).toContain(`<td data-profil="${avec.id}">Chauffeur</td>`);
  expect(res.text).toContain(`<td data-profil="${sans.id}">-</td>`);
});
