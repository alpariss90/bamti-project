// Sorties chauffeur, fonctionnalité 6 : répartition en ventes (services/sortiesChauffeur.js repartir) —
// ventes sans bon datées du jour de la sortie, paiements au nom de la personne qui répartit, bonus, « Pas payé »,
// manque du chauffeur, caisse clôturée, annulation d'une vente (rien ne rentre en stock, manque recalculé) ;
// écrans /sorties-chauffeur/repartition et /sorties-chauffeur/sortie/:id, droits, compteur du menu.
const { viderBase, creerUtilisateur, creerClient, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const { construireMenu, calculerCompteurs } = require('../../utils/menu');
const stockEau = require('../../services/stockEau');
const sc = require('../../services/sortiesChauffeur');
const STOCK = require('../../config/stock');

const { SortieChauffeur, Vente, Paiement, BonEnlevement, CaisseJournee, StockSachetEntree, sequelize } = db;

let anonyme;
let ali;
let halima;

beforeAll(async () => {
  await viderBase();
  anonyme = await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  halima = await creerClient({ nom: 'Maison', prenom: 'Halima' });
  await StockSachetEntree.create({ quantite: 100000, date_production: aujourdhui(), observation: 'production test' });
});
beforeEach(() => { STOCK.bonsActifs = true; });
afterEach(() => { STOCK.bonsActifs = false; });
afterAll(fermer);

const refuse = (promesse, extrait) => expect(promesse).rejects.toThrow(extrait);

// Sortie de `quantite` sachets, chargée puis rentrée avec `ramene` sachets : consommé = quantite − ramene
async function sortieRentree(quantite = 1000, ramene = 100) {
  const admin = await creerUtilisateur('admin');
  const usine = await creerUtilisateur('usine');
  const s = await sc.creer({ quantite, chauffeur: 'Issa', immatriculation: 'AB 1', id_user: admin.id });
  await sc.charger({ id_sortie: s.id, id_user: usine.id });
  await sc.enregistrerRetour({ id_sortie: s.id, ramene, id_user: usine.id });
  return s.reload();
}

const ligne = (client, quantite, extra = {}) => ({ id_client: client.id, quantite, prix_unitaire: 25, bonus: '0', paiement: 'total', montant_recu: '', ...extra });

// Corps du formulaire comme l'envoie le navigateur : lignes[0][id_client]=…&lignes[0][quantite]=…
// (supertest, lui, n'écrit pas les numéros de ligne d'un tableau d'objets)
// nb_lignes : nombre de lignes annoncé par la page (garde-fou contre des lignes perdues en route)
const formulaire = (lignes, nb = lignes.length) => [`nb_lignes=${nb}`, ...lignes
  .flatMap((l, i) => Object.entries(l).map(([c, v]) => `${encodeURIComponent(`lignes[${i}][${c}]`)}=${encodeURIComponent(v)}`))]
  .join('&');

describe('répartition (service)', () => {
  test('ventes sans bon, datées du jour de la sortie, au nom du répartiteur ; paiements ; manque', async () => {
    const gest = await creerUtilisateur('gestionnaire');
    const s = await sortieRentree(1000, 100); // consommé 900
    const physiqueAvant = (await stockEau.calculerStocks()).physique;
    await s.update({ date_sortie: '2026-11-02' }); // répartition en retard : date de la sortie
    await sc.repartir({
      id_sortie: s.id, user: gest,
      lignes: [
        ligne(ali, 500, { bonus: 40 }),
        ligne(halima, 200, { paiement: 'echellonner', montant_recu: 1000 }),
        ligne(anonyme, 100, { paiement: 'rien' }),
      ],
    });
    await s.reload();
    expect(s).toMatchObject({ statut: 'repartie', vendu: 800, bonus: 40, manque: 60, id_user_repartition: gest.id });

    const ventes = await Vente.findAll({ where: { id_sortie: s.id }, order: [['id', 'ASC']] });
    expect(ventes.map(v => [v.id_client, v.quantite, v.bonus, Number(v.montant), v.type_paiement])).toEqual([
      [ali.id, 500, 40, 12500, 'total'],
      [halima.id, 200, 0, 5000, 'echellonner'],
      [anonyme.id, 100, 0, 2500, 'echellonner'],
    ]);
    for (const v of ventes) {
      expect(String(v.date_vente).slice(0, 10)).toBe('2026-11-02');
      expect(v).toMatchObject({ user: gest.id, livreur: 'Issa', type_vente: 'livrer' });
      expect(await BonEnlevement.count({ where: { origine_type: 'vente', origine_id: v.id } })).toBe(0);
    }
    const paiements = await Paiement.findAll({ where: { id_vente: ventes.map(v => v.id) }, order: [['id_vente', 'ASC']] });
    expect(paiements.map(p => Number(p.montant))).toEqual([12500, 1000, 0]); // « Pas payé » : paiement à 0
    paiements.forEach(p => { expect(p.id_user).toBe(gest.id); expect(String(p.date).slice(0, 10)).toBe('2026-11-02'); });
    // Aucun sachet de plus ne sort : ils sont partis avec le bon de la sortie
    expect((await stockEau.calculerStocks()).physique).toBe(physiqueAvant);
  });

  test('aucune ligne : tout le consommé est en manque', async () => {
    const admin = await creerUtilisateur('admin');
    const s = await sortieRentree(300, 0);
    await sc.repartir({ id_sortie: s.id, lignes: [], user: admin });
    expect((await s.reload())).toMatchObject({ statut: 'repartie', vendu: 0, bonus: 0, manque: 300 });
  });

  test('refus : plus que le consommé (bonus compris), bonus à l’Anonyme, 0 F en partie, statut', async () => {
    const admin = await creerUtilisateur('admin');
    const s = await sortieRentree(1000, 400); // consommé 600
    await refuse(sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 580, { bonus: 30 })] }), 'n’en a consommé que 600');
    await refuse(sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(anonyme, 100, { bonus: 5 })] }), 'Ligne 1');
    await refuse(sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 10), ligne(halima, 10, { paiement: 'echellonner', montant_recu: 0 })] }),
      'Ligne 2 : montant reçu à 0 — choisissez « Pas payé »');
    await refuse(sc.repartir({ id_sortie: s.id, user: admin, lignes: [{ id_client: '', quantite: 10, prix_unitaire: 25, paiement: 'total' }] }), 'choisissez le client');
    expect(await Vente.count({ where: { id_sortie: s.id } })).toBe(0);
    expect((await s.reload()).statut).toBe('rentree');

    await sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 100)] });
    await refuse(sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 100)] }), 'Impossible de répartir');

    const enVille = await sc.creer({ quantite: 50, chauffeur: 'A', immatriculation: 'B', id_user: admin.id });
    await refuse(sc.repartir({ id_sortie: enVille.id, user: admin, lignes: [] }), 'Impossible de répartir');
  });

  test('caisse du jour clôturée : refusé au gestionnaire, accepté pour l’admin (qui ne clôture pas)', async () => {
    const gest = await creerUtilisateur('gestionnaire');
    const admin = await creerUtilisateur('admin');
    const s = await sortieRentree(200, 0);
    await CaisseJournee.create({ id_user: gest.id, date: aujourdhui(), montant_encaisse: 0, id_detenteur: gest.id, montant_detenu: 0 });
    await refuse(sc.repartir({ id_sortie: s.id, user: gest, lignes: [ligne(ali, 100)] }), 'Demandez à l’admin de faire cette répartition.');
    // Rien d'encaissé (« Pas payé ») : pas de contrôle de caisse
    const s2 = await sortieRentree(200, 0);
    await sc.repartir({ id_sortie: s2.id, user: gest, lignes: [ligne(ali, 100, { paiement: 'rien' })] });
    await sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 100)] });
    expect((await s.reload()).statut).toBe('repartie');
  });
});

describe('écrans (web)', () => {
  let s;
  beforeEach(async () => { s = await sortieRentree(1000, 200); }); // consommé 800

  test('gestionnaire : liste, fiche, répartition validée, message et ventes affichées', async () => {
    const { agent } = await connecterWeb('gestionnaire');
    let page = await agent.get('/sorties-chauffeur/repartition');
    expect(page.status).toBe(200);
    expect(page.text).toContain(`/sorties-chauffeur/sortie/${s.id}`);

    page = await agent.get(`/sorties-chauffeur/sortie/${s.id}`);
    expect(page.text).toContain('id="formRepartition"');
    expect(page.text).toContain('data-consomme="800"');
    expect(page.text).toContain('Boutique Ali');
    expect(page.text).toContain('entre dans votre caisse');

    page = await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send(formulaire([
      ligne(ali, 600, { bonus: 50 }), { id_client: '', quantite: '', prix_unitaire: '', bonus: '', paiement: 'total', montant_recu: '' },
    ])));
    expect(page.text).toContain(`Sortie n° ${s.id} répartie : 600 sachet(s) vendu(s), 50 de bonus. Manque du chauffeur : 150 sachet(s).`);
    expect(page.text).toContain('id="ventesSortie"');
    expect(page.text).not.toContain('id="formRepartition"');
    expect(await Vente.count({ where: { id_sortie: s.id } })).toBe(1);
  });

  test('erreur : message, saisie conservée, rien d’enregistré', async () => {
    const { agent } = await connecterWeb('admin');
    const page = await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send(formulaire([ligne(ali, 900)])));
    expect(page.text).toContain('n’en a consommé que 800');
    expect(page.text).toContain('Rien n’a été enregistré');
    expect(page.text).toContain('"quantite":"900"');
    expect((await s.reload()).statut).toBe('rentree');
  });

  test('lignes perdues en route (nombre annoncé différent) ou nombre absent : refusé, rien d’enregistré', async () => {
    const { agent } = await connecterWeb('admin');
    let page = await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send(formulaire([ligne(ali, 100)], 3)));
    expect(page.text).toContain('Le formulaire n’est pas arrivé complet');
    page = await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send({}));
    expect(page.text).toContain('Le formulaire n’est pas arrivé complet');
    expect((await s.reload()).statut).toBe('rentree');
    // Aucune ligne, annoncée comme telle : tout le consommé passe en manque
    await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send(formulaire([])));
    expect((await s.reload())).toMatchObject({ statut: 'repartie', manque: 800 });
  });

  test('plus de 20 lignes (formulaire reçu en objet) : toutes lues', async () => {
    const { agent } = await connecterWeb('admin');
    const lignes = Array.from({ length: 25 }, () => ligne(ali, 10, { paiement: 'rien' }));
    await pageApres(agent, await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send(formulaire(lignes)));
    expect(await Vente.count({ where: { id_sortie: s.id } })).toBe(25);
    expect((await s.reload()).manque).toBe(550);
  });

  test('droits : caissière et usine refusées ; compteur « Sorties à répartir »', async () => {
    for (const profil of ['caissier', 'usine']) {
      const { agent } = await connecterWeb(profil);
      expect((await agent.get('/sorties-chauffeur/repartition')).headers.location).toBe('/');
      expect((await agent.post(`/sorties-chauffeur/repartir/${s.id}`).type('form').send({})).headers.location).toBe('/');
    }
    const rentrees = await SortieChauffeur.count({ where: { statut: 'rentree' } });
    expect((await calculerCompteurs('gestionnaire')).sortiesARepartir).toBe(rentrees);
    const menu = profil => JSON.stringify(construireMenu({ profil, chemin: '/', compteurs: {} }));
    expect(menu('gestionnaire')).toContain('/sorties-chauffeur/repartition');
    expect(menu('admin')).toContain('/sorties-chauffeur/repartition');
    expect(menu('caissier')).not.toContain('/sorties-chauffeur/repartition');
  });

  test('page de l’admin : bouton « Répartir » pour une sortie rentrée', async () => {
    const { agent } = await connecterWeb('admin');
    const page = await agent.get('/sorties-chauffeur/index');
    expect(page.text).toMatch(new RegExp(`href="/sorties-chauffeur/sortie/${s.id}">Répartir`));
  });
});

describe('annulation d’une vente de la répartition', () => {
  test('rien ne rentre en stock, le manque est recalculé, id_sortie gardé dans ventes_annuler', async () => {
    const s = await sortieRentree(500, 0);
    const admin = await creerUtilisateur('admin');
    await sc.repartir({ id_sortie: s.id, user: admin, lignes: [ligne(ali, 300, { bonus: 20 }), ligne(halima, 100)] });
    expect((await s.reload()).manque).toBe(80);
    const vente = await Vente.findOne({ where: { id_sortie: s.id, id_client: ali.id } });
    const physiqueAvant = (await stockEau.calculerStocks()).physique;

    const { agent } = await connecterWeb('admin');
    await pageApres(agent, await agent.post(`/ventes/annuler/${vente.id}`).type('form').send({ observation: 'client inconnu' }));
    expect(await Vente.findByPk(vente.id)).toBeNull();
    expect((await stockEau.calculerStocks()).physique).toBe(physiqueAvant);
    expect((await s.reload())).toMatchObject({ statut: 'repartie', vendu: 100, bonus: 0, manque: 400 });
    const [[annulee]] = await sequelize.query('SELECT id_sortie FROM ventes_annuler WHERE id = ?', { replacements: [vente.id] });
    expect(annulee.id_sortie).toBe(s.id);
  });
});

// ── F7 : clôture du gestionnaire bloquée tant qu'une sortie chargée du jour n'est pas répartie ──
describe('clôture de caisse du gestionnaire (F7)', () => {
  const caisse = require('../../services/caisse');
  let gest;
  let admin;

  beforeAll(async () => {
    await viderBase(); // aucune sortie laissée par les tests précédents
    anonyme = await creerClient({ nom: 'Anonyme', prenom: '' });
    ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
    halima = await creerClient({ nom: 'Maison', prenom: 'Halima' });
    await StockSachetEntree.create({ quantite: 100000, date_production: aujourdhui(), observation: 'production test' });
  });

  test('bloquée par une sortie en ville ou rentrée du jour ; débloquée après la répartition ; une sortie non chargée ne bloque pas', async () => {
    ({ user: gest } = await connecterWeb('gestionnaire'));
    admin = await creerUtilisateur('admin');
    const cloturer = () => sequelize.transaction(t => caisse.cloturer({ user: gest, date: aujourdhui(), idDestinataire: admin.id, montant: 2500, transaction: t }));

    // Le gestionnaire encaisse en répartissant une première sortie
    const premiere = await sortieRentree(300, 0);
    await sc.repartir({ id_sortie: premiere.id, user: gest, lignes: [ligne(ali, 100)] });

    // Une autre sortie du jour, chargée (en ville) : clôture refusée, la sortie est nommée
    const usine = await creerUtilisateur('usine');
    const enVille = await sc.creer({ quantite: 200, chauffeur: 'Moussa', immatriculation: 'X 2', id_user: admin.id });
    await sc.charger({ id_sortie: enVille.id, id_user: usine.id });
    await refuse(cloturer(), `Sortie n° ${enVille.id} (Moussa, en ville) pas encore répartie(s)`);
    let jours = await caisse.journeesACloturer(gest.id, 'gestionnaire');
    expect(jours[0].sortiesNonReparties).toBe(`Sortie n° ${enVille.id} (Moussa, en ville)`);
    expect((await caisse.journeesACloturer(gest.id))[0].sortiesNonReparties).toBe(''); // sans profil (pastille du menu)

    // Rentrée : toujours bloquée
    await sc.enregistrerRetour({ id_sortie: enVille.id, ramene: 0, id_user: usine.id });
    await refuse(cloturer(), `Sortie n° ${enVille.id} (Moussa, rentrée)`);

    // Autorisée seulement (jamais chargée) : ne bloque pas
    await sc.creer({ quantite: 50, chauffeur: 'Ali', immatriculation: 'X 3', id_user: admin.id });
    // L'admin répartit (ne touche pas la caisse du gestionnaire) → clôture permise
    await sc.repartir({ id_sortie: enVille.id, user: admin, lignes: [] });
    jours = await caisse.journeesACloturer(gest.id, 'gestionnaire');
    expect(jours[0].sortiesNonReparties).toBe('');
    await cloturer();
    expect(await CaisseJournee.count({ where: { id_user: gest.id } })).toBe(1);
  });

  test('la caissière n’est pas bloquée ; page « Ma caisse » du gestionnaire : avertissement et bouton désactivé', async () => {
    const usine = await creerUtilisateur('usine');
    admin = admin || await creerUtilisateur('admin');
    const s = await sc.creer({ quantite: 100, chauffeur: 'Abdou', immatriculation: 'X 4', id_user: admin.id });
    await sc.charger({ id_sortie: s.id, id_user: usine.id });

    const { agent, user: autreGest } = await connecterWeb('gestionnaire');
    const encaisse = await sortieRentree(100, 0);
    await sc.repartir({ id_sortie: encaisse.id, user: autreGest, lignes: [ligne(ali, 10)] });
    const page = await agent.get('/caisse/index');
    expect(page.text).toContain('class="small text-danger mt-1 sorties-bloquantes"');
    expect(page.text).toContain(`Sortie n° ${s.id} (Abdou, en ville)`);
    expect(page.text).toMatch(/btn btn-sm btn-primary" disabled/);

    const { user: caissiere } = await connecterWeb('caissier');
    const vente = await Vente.create({ type_vente: 'usine', quantite: 1, prix_unitaire: 25, montant: 25, id_client: ali.id, type_paiement: 'total', date_vente: aujourdhui(), user: caissiere.id });
    await Paiement.create({ id_vente: vente.id, montant: 25, date: aujourdhui(), id_user: caissiere.id });
    await sequelize.transaction(t => caisse.cloturer({ user: caissiere, date: aujourdhui(), idDestinataire: admin.id, montant: 25, transaction: t }));
    expect(await CaisseJournee.count({ where: { id_user: caissiere.id } })).toBe(1);
  });
});
