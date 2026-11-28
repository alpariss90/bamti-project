// Étape 3, fonctionnalité 4 : feuilles des réservations avec QR de tournée — imprimer depuis « Réservations du jour »
// (du jour + en retard) ou « Non livrées », feuille (adresse, « Payé », pas de montant), cases non cochables,
// feuilles du jour (réimprimer, annuler : admin et gestionnaire), réservation livrée EN ENTIER marquée « livrée »
// automatiquement au retour (livreur de la feuille), livrée en partie : reste non livrée ; bouton 🖨 d'une ligne
// inchangé ; script des réservations non livrées le jour de la bascule ; avant la bascule : pages comme avant.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const STOCK = require('../../config/stock');
const { creerBonsManquants } = require('../../scripts/bonsReservationsNonLivrees');

const { Reservation, BonEnlevement, Tournee, StockSachetEntree } = db;

let admin;
let caissier;

beforeEach(async () => {
  await viderBase();
  await creerClient({ nom: 'Anonyme', prenom: 'Anonyme' }); // id 1 : client des réservations
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  STOCK.bonsActifs = true;
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
async function reserver(champs = {}) {
  await pageApres(admin.agent, await admin.agent.post('/reservations/create').type('form').send({
    nom_prenom: 'Awa Issa', telephone: '90000000', adresse: 'Koubia, rue 12', prix_unitaire: 350, qte: 200, date_livraison: aujourdhui(), ...champs,
  }));
  return Reservation.findOne({ order: [['id', 'DESC']] });
}
const imprimer = (agent, ids, extra = {}) =>
  agent.post('/reservations/tournee').type('form')
    .send({ ids, livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE', retour: '/reservations/jour', ...extra });
const bonDe = r => BonEnlevement.findOne({ where: { origine_type: 'reservation', origine_id: r.id } });

describe('imprimer la feuille de tournée des réservations', () => {
  test('du jour + en retard : tournée créée ; feuille avec adresse et « Payé », sans montant', async () => {
    const r1 = await reserver();
    const r2 = await reserver({ nom_prenom: 'Moussa Ali', adresse: 'Lazaret', qte: 50, date_livraison: ajouterJours(aujourdhui(), -1) });
    const res = await imprimer(caissier.agent, [r1.id, r2.id]);
    const t = await Tournee.findOne();
    expect(t).toMatchObject({ type: 'reservation', livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE' });
    expect(res.headers.location).toBe(`/reservations/tournee/${t.id}/feuille?imprimer=1`);
    const html = (await caissier.agent.get(res.headers.location)).text;
    expect(html).toContain('Feuille de tournée — réservations');
    expect(html).toContain('Koubia, rue 12');
    expect(html).toContain('Lazaret');
    expect(html).toContain('<strong>Payé</strong>');
    expect(html).toContain('Déjà payé');
    expect(html).not.toContain('Montant (F)');
    expect(html).toContain(`Réservation n° ${r1.id}`);
    expect(html).toMatch(/Total \(2 clients\)[\s\S]*?250/);
  });

  test('depuis « Non livrées » : retour sur cette page en cas d’erreur', async () => {
    const res = await imprimer(admin.agent, [], { retour: '/reservations/non-livrees' });
    expect(res.headers.location).toBe('/reservations/non-livrees');
    expect(await texte(admin.agent, res)).toContain('Cochez au moins une réservation');
    // adresse de retour inconnue : page principale
    expect((await imprimer(admin.agent, [], { retour: 'https://ailleurs' })).headers.location).toBe('/reservations/jour');
  });

  test('pages : cases cochables ou non (sur une feuille, livrée), feuilles du jour, annuler réservé à la gestion', async () => {
    const r1 = await reserver();
    const r2 = await reserver({ nom_prenom: 'Moussa Ali' });
    await imprimer(admin.agent, [r1.id]);
    const t = await Tournee.findOne();
    let html = (await admin.agent.get('/reservations/jour')).text;
    expect(html).toContain('id="btnFeuilleTournee"');
    expect(html).toMatch(new RegExp(`value="${r1.id}" disabled`));
    expect(html).not.toMatch(new RegExp(`value="${r2.id}" disabled`));
    expect(html).toContain(`Sur la feuille n° ${stockEau.formaterCode(t.code)} (pas encore partie)`);
    expect(html).toContain(`data-feuille="${t.code}"`);
    expect(html).toContain(`data-annuler="${t.code}"`);
    expect((await caissier.agent.get('/reservations/jour')).text).not.toContain(`data-annuler="${t.code}"`);

    html = (await admin.agent.get('/reservations/non-livrees')).text;
    expect(html).toContain('id="btnFeuilleTournee"');
    expect(html).toMatch(new RegExp(`value="${r1.id}" disabled`));
    expect(html).toContain('class="col-case"'); // le bouton 🖨 d'une ligne ignore cette colonne

    const refus = await caissier.agent.post(`/reservations/tournee/${t.id}/annuler`).type('form').send({ motif: 'x' });
    expect(refus.headers.location).toBe('/dashboard/index');
    expect(await texte(admin.agent, await admin.agent.post(`/reservations/tournee/${t.id}/annuler`).type('form').send({ motif: 'erreur' }))).toContain('ses réservations peuvent repartir');
  });
});

describe('retour de la tournée', () => {
  test('livrée en entier : « livrée » automatiquement avec le livreur de la feuille ; en partie : reste non livrée', async () => {
    const entiere = await reserver({ nom_prenom: 'Awa Issa', qte: 200 });
    const partielle = await reserver({ nom_prenom: 'Moussa Ali', qte: 100 });
    await imprimer(admin.agent, [entiere.id, partielle.id]);
    const t = await tournees.trouverTournee((await Tournee.findOne()).code);
    await tournees.depart({ id_tournee: t.id, id_user: admin.user.id });
    const ligne = r => t.lignes.find(l => l.bon.origine_id === r.id).id;
    await tournees.retour({ id_tournee: t.id, ramenes: { [ligne(entiere)]: 0, [ligne(partielle)]: 30 }, id_user: admin.user.id });

    expect(await entiere.reload()).toMatchObject({ is_livre: true, nom_livreur: 'Issa Moussa' });
    expect((await partielle.reload()).is_livre).toBe(false);
    expect(stockEau.resteBon(await bonDe(partielle))).toBe(30);
    // la réservation livrée en partie repart avec son reste
    await imprimer(admin.agent, [partielle.id], { livreur: 'Moussa' });
    const t2 = await Tournee.findOne({ where: { statut: 'preparee' } });
    expect((await tournees.trouverTournee(t2.code)).lignes[0].quantite_prevue).toBe(30);
  });
});

describe('le jour de la bascule : bons des réservations non livrées', () => {
  test('un bon par réservation non livrée sans bon, vente existante ; relancer ne crée rien', async () => {
    STOCK.bonsActifs = false;
    const sansBon = await reserver({ nom_prenom: 'Awa Issa', qte: 120 });
    const livree = await reserver({ nom_prenom: 'Moussa Ali' });
    await livree.update({ is_livre: true });
    const venteAnnulee = await reserver({ nom_prenom: 'Halima' });
    await db.Vente.destroy({ where: { id: venteAnnulee.id_vente } });
    STOCK.bonsActifs = true;

    expect(await creerBonsManquants()).toBe(1);
    expect(await creerBonsManquants()).toBe(0);
    expect(await bonDe(sansBon)).toMatchObject({ quantite_due: 120, beneficiaire: 'Awa Issa', statut: 'ouvert' });
  });
});

describe('avant la bascule', () => {
  test('pages comme avant : pas de feuille de tournée ni de cases', async () => {
    STOCK.bonsActifs = false;
    await reserver();
    for (const url of ['/reservations/jour', '/reservations/non-livrees']) {
      const html = (await admin.agent.get(url)).text;
      expect(html).not.toContain('id="btnFeuilleTournee"');
      expect(html).not.toContain('class="col-case"');
    }
  });
});
