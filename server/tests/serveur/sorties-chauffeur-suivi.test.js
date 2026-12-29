// Sorties chauffeur, fonctionnalité 8 : historique (/sorties-chauffeur/historique) — sorties chargées d'une période,
// total par chauffeur (noms regroupés sans tenir compte des majuscules), manque seulement après la répartition,
// filtre chauffeur, version imprimable, droits ; bonus de la répartition dans le suivi des bonus (origine « sortie »).
const { viderBase, creerUtilisateur, creerClient, connecterWeb, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const { construireMenu } = require('../../utils/menu');
const sc = require('../../services/sortiesChauffeur');
const bonusSuivi = require('../../services/bonusSuivi');
const STOCK = require('../../config/stock');

const { Vente, StockSachetEntree } = db;

let admin;
let gest;
let usine;
let ali;

beforeAll(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  admin = await creerUtilisateur('admin');
  gest = await creerUtilisateur('gestionnaire', { nom: 'Gestionnaire Test' });
  usine = await creerUtilisateur('usine');
  await StockSachetEntree.create({ quantite: 100000, date_production: aujourdhui(), observation: 'production test' });

  // Issa : 2 sorties réparties (manque 50 puis 0) ; « issa » (minuscules) : 1 sortie en ville ; Moussa : 1 rentrée
  const sortie = async (chauffeur, quantite) => {
    const s = await sc.creer({ quantite, chauffeur, immatriculation: 'AB 1', id_user: admin.id });
    await sc.charger({ id_sortie: s.id, id_user: usine.id });
    return s;
  };
  const rentrer = (s, ramene) => sc.enregistrerRetour({ id_sortie: s.id, ramene, id_user: usine.id });
  const l = (quantite, bonus) => ({ id_client: ali.id, quantite, prix_unitaire: 25, bonus, paiement: 'total' });

  const a = await sortie('Issa', 1000);
  await rentrer(a, 100); // consommé 900
  await sc.repartir({ id_sortie: a.id, user: gest, lignes: [l(800, 50)] }); // manque 50
  const b = await sortie('Issa', 200);
  await rentrer(b, 0);
  await sc.repartir({ id_sortie: b.id, user: gest, lignes: [l(200, 0)] }); // manque 0
  await sortie('issa ', 300); // en ville
  const m = await sortie('Moussa', 400);
  await rentrer(m, 100); // rentrée, pas répartie
  // Ne comptent pas : autorisée (pas chargée), annulée
  await sc.creer({ quantite: 50, chauffeur: 'Issa', immatriculation: 'X', id_user: admin.id });
  const annulee = await sc.creer({ quantite: 60, chauffeur: 'Issa', immatriculation: 'X', id_user: admin.id });
  await sc.annuler({ id_sortie: annulee.id, id_user: admin.id });
});
afterAll(async () => { STOCK.bonsActifs = false; await fermer(); });

const jour = aujourdhui();

test('historique : sorties chargées seulement, total par chauffeur, manque après la répartition', async () => {
  const h = await sc.historique({ du: jour, au: jour });
  expect(h.lignes).toHaveLength(4);
  const issa = h.parChauffeur.find(c => c.chauffeur === 'Issa');
  expect(issa).toMatchObject({ nb: 3, a_finir: 1, charge: 1500, ramene: 100, vendu: 1000, bonus: 50, manque: 50, montant: 25000 });
  expect(h.parChauffeur.find(c => c.chauffeur === 'Moussa')).toMatchObject({ nb: 1, a_finir: 1, ramene: 100, manque: 0, vendu: 0 });
  expect(h.parChauffeur[0].chauffeur).toBe('Issa'); // le plus gros manque d'abord
  expect(h.total).toMatchObject({ nb: 4, charge: 1900, manque: 50 });
  const enVille = h.lignes.find(x => x.statut === 'chargee');
  expect(enVille).toMatchObject({ ramene: null, manque: null, montant: null });

  expect((await sc.historique({ du: jour, au: jour, chauffeur: 'mous' })).lignes.map(x => x.chauffeur)).toEqual(['Moussa']);
  expect((await sc.historique({ du: '2026-01-01', au: '2026-01-31' })).lignes).toEqual([]);
});

test('page : admin et gestionnaire ; filtres ; version imprimable ; caissière et usine refusées ; menu', async () => {
  for (const profil of ['admin', 'gestionnaire']) {
    const { agent } = await connecterWeb(profil);
    const page = await agent.get(`/sorties-chauffeur/historique?du=${jour}&au=${jour}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="parChauffeur"');
    expect(page.text).toMatch(/Issa[\s\S]*?1 pas encore répartie\(s\)/);
  }
  const { agent } = await connecterWeb('admin');
  let page = await agent.get(`/sorties-chauffeur/historique?du=${jour}&au=${jour}&chauffeur=Moussa`);
  expect(page.text).not.toContain('<td>Issa');
  page = await agent.get(`/sorties-chauffeur/historique?du=${jour}&au=${jour}&imprimer=1`);
  expect(page.text).toContain('Sorties chauffeur : historique et manques');
  expect(page.text).toContain('window.print()');
  page = await agent.get('/sorties-chauffeur/historique?du=2026-01-01&au=2026-01-31');
  expect(page.text).toContain('Aucune sortie sur cette période.');

  for (const profil of ['caissier', 'usine']) {
    const { agent: autre } = await connecterWeb(profil);
    expect((await autre.get('/sorties-chauffeur/historique')).headers.location).toBe('/');
  }
  const menu = profil => JSON.stringify(construireMenu({ profil, chemin: '/', compteurs: {} }));
  expect(menu('gestionnaire')).toContain('/sorties-chauffeur/historique');
  expect(menu('caissier')).not.toContain('/sorties-chauffeur/historique');
});

test('suivi des bonus : le bonus de la répartition compte une fois, origine « Sortie chauffeur », donné par le répartiteur', async () => {
  const ventes = await Vente.findAll({ where: { id_sortie: { [require('sequelize').Op.ne]: null } } });
  expect(ventes.every(v => v.bonus_origine === 'sortie')).toBe(true);

  const { lignes, total } = await bonusSuivi.detail({ du: jour, au: jour });
  expect(lignes).toHaveLength(1);
  expect(lignes[0]).toMatchObject({ origine: 'sortie', origine_libelle: 'Sortie chauffeur', bonus: 50, quantite: 800,
    donne_par: 'Gestionnaire Test', etat: 'Remis par le chauffeur', client: 'Boutique Ali' });
  expect(lignes[0].reference).toMatch(/^Vente n° \d+ \(sortie n° \d+\)$/);
  expect(total.bonus).toBe(50);
  expect((await bonusSuivi.detail({ du: jour, au: jour, origine: 'sortie' })).lignes).toHaveLength(1);

  const { utilisateurs } = await bonusSuivi.situation({ du: jour, au: jour });
  expect(utilisateurs[0].parOrigine.sortie).toBe(50);

  const { agent } = await connecterWeb('admin');
  const page = await agent.get(`/bonus/detail?du=${jour}&au=${jour}`);
  expect(page.text).toContain('Sortie chauffeur');
});
