// Étape 3, fonctionnalité 5 : API tournées de l'application « BAMTI Usine » (/api/scan/lire, /api/scan/tournees) —
// code scanné bon ou tournée, détail d'une tournée, départ (tout, ligne baissée, refus), retour (livré, stock remis,
// réservation livrée), uuid anti-doublon, liste du jour (à charger, à rentrer, en retard), « Mes opérations »
// regroupées par tournée, droits (gestionnaire en lecture, jeton revendeur refusé).
const crypto = require('crypto');
const { viderBase, creerUtilisateur, connecterMobile, request, app, MOT_DE_PASSE, db, fermer, creerTourneeSansBonus } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');
const STOCK = require('../../config/stock');

const { Commande, Reservation, Tournee, StockSachetEntree } = db;

let usine;
let gestionnaire;
let bonAli;
let bonHalima;
let tournee;

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil, profil === 'usine' ? { nom: 'Malan Usine' } : {});
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, token: res.body.token };
}

const api = (methode, chemin, token, corps) => {
  const r = request(app)[methode](`/api/scan${chemin}`).set('Authorization', `Bearer ${token}`);
  return corps ? r.send(corps) : r;
};
const uuid = () => crypto.randomUUID();
const physique = async () => (await stockEau.calculerStocks()).physique;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  usine = await connecterScan('usine');
  gestionnaire = await connecterScan('gestionnaire');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  const ali = await db.Client.create({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  const cAli = await Commande.create({ id_client: ali.id, quantite: 100, prix_unitaire: 350, telephone: '96112233' });
  const cHalima = await Commande.create({ id_client: ali.id, quantite: 60, prix_unitaire: 350 });
  bonAli = await stockEau.creerBon({ origine_type: 'commande', origine_id: cAli.id, beneficiaire: 'Boutique Ali', quantite: 100, id_user: usine.user.id });
  bonHalima = await stockEau.creerBon({ origine_type: 'commande', origine_id: cHalima.id, beneficiaire: 'Maison Halima', quantite: 60, id_user: usine.user.id });
  tournee = await creerTourneeSansBonus({ type: 'commande', ids_bons: [bonAli.id, bonHalima.id], livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE', id_user: usine.user.id });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const ligne = (d, nom) => d.lignes.find(l => l.client === nom);

describe('lire un code scanné', () => {
  test('bon, tournée (espaces acceptés), ou inconnu', async () => {
    expect((await api('get', `/lire/${bonAli.code}`, usine.token)).body).toMatchObject({ type: 'bon', code: bonAli.code });
    const r = await api('get', `/lire/${stockEau.formaterCode(tournee.code).replace(' ', '%20')}`, usine.token);
    expect(r.body).toMatchObject({ type: 'tournee', code: tournee.code });
    const inconnu = await api('get', '/lire/0000000000', usine.token);
    expect(inconnu.status).toBe(404);
    expect(inconnu.body.message).toContain('ni un bon, ni une feuille');
  });
});

describe('détail d’une tournée', () => {
  test('en-tête, lignes (client, téléphone, prévu, reste), totaux ; numéro inconnu : 404', async () => {
    await stockEau.enlever({ id_bon: bonHalima.id, quantite: 10, id_user: usine.user.id }); // client venu à l'usine
    const r = await api('get', `/tournees/${tournee.code}`, gestionnaire.token);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({
      code: tournee.code, code_affiche: stockEau.formaterCode(tournee.code), type: 'commande', statut: 'preparee',
      livreur: 'Issa Moussa', immatriculation: 'AB 1234 NE', depart: null, retour: null,
      totaux: { lignes: 2, prevu: 160, charge: 0 },
    });
    expect(ligne(r.body.data, 'Boutique Ali')).toMatchObject({ telephone: '96112233', prevu: 100, reste: 100, charge: null, livre: null });
    expect(ligne(r.body.data, 'Maison Halima')).toMatchObject({ prevu: 60, reste: 50 });
    expect((await api('get', '/tournees/0000000000', usine.token)).status).toBe(404);
  });
});

describe('départ et retour', () => {
  test('départ : quantités par ligne (commande : entière ou 0), stock en baisse, auteur ; double envoi = déjà enregistré', async () => {
    const d = (await api('get', `/tournees/${tournee.code}`, usine.token)).body.data;
    const u = uuid();
    const avant = await physique();
    const r = await api('post', `/tournees/${tournee.code}/depart`, usine.token, {
      uuid: u, quantites: { [ligne(d, 'Maison Halima').id]: 0 },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ deja_enregistre: false, message: 'Départ enregistré : 100 sachets chargés.' });
    expect(r.body.data).toMatchObject({ statut: 'partie', depart: { par: 'Malan Usine' } });
    expect(await physique()).toBe(avant - 100);

    const bis = await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: u });
    expect(bis.body.deja_enregistre).toBe(true);
    expect(await physique()).toBe(avant - 100);
    const autre = await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid() });
    expect(autre.status).toBe(400);
    expect(autre.body.message).toContain('déjà partie');
  });

  test('départ refusé : sans uuid, dépassement du reste, tout à 0 (rien n’a bougé)', async () => {
    const d = (await api('get', `/tournees/${tournee.code}`, usine.token)).body.data;
    expect((await api('post', `/tournees/${tournee.code}/depart`, usine.token, {})).body.message).toContain('uuid');
    const trop = await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid(), quantites: { [ligne(d, 'Boutique Ali').id]: 101 } });
    expect(trop.status).toBe(400);
    expect(trop.body.message).toContain('chargez toute la ligne (100 sachets) ou 0');
    const partiel = await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid(), quantites: { [ligne(d, 'Boutique Ali').id]: 40 } });
    expect(partiel.body.message).toContain('chargez toute la ligne (100 sachets) ou 0');
    const zero = await api('post', `/tournees/${tournee.code}/depart`, usine.token, {
      uuid: uuid(), quantites: { [ligne(d, 'Boutique Ali').id]: 0, [ligne(d, 'Maison Halima').id]: 0 },
    });
    expect(zero.body.message).toContain('Rien à charger');
    expect((await Tournee.findByPk(tournee.id)).statut).toBe('preparee');
  });

  test('retour : livré par ligne, stock remis, commentaire ; ligne oubliée refusée ; double envoi', async () => {
    await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid() });
    const d = (await api('get', `/tournees/${tournee.code}`, usine.token)).body.data;
    const oubli = await api('post', `/tournees/${tournee.code}/retour`, usine.token, { uuid: uuid(), ramenes: { [ligne(d, 'Boutique Ali').id]: 0 } });
    expect(oubli.status).toBe(400);
    expect(oubli.body.message).toContain('indiquez ce qui revient');

    const partiel = await api('post', `/tournees/${tournee.code}/retour`, usine.token, {
      uuid: uuid(), ramenes: { [ligne(d, 'Boutique Ali').id]: 0, [ligne(d, 'Maison Halima').id]: 15 },
    });
    expect(partiel.status).toBe(400);
    expect(partiel.body.message).toContain('pas de retour partiel pour une commande');

    const avant = await physique();
    const u = uuid();
    const r = await api('post', `/tournees/${tournee.code}/retour`, usine.token, {
      uuid: u, ramenes: { [ligne(d, 'Boutique Ali').id]: 0, [ligne(d, 'Maison Halima').id]: 60 }, commentaire: 'Halima absente',
    });
    expect(r.body).toMatchObject({ deja_enregistre: false, message: 'Retour enregistré : 100 sachets livrés, 60 remis en stock.' });
    expect(r.body.data).toMatchObject({ statut: 'rentree', retour: { par: 'Malan Usine', commentaire: 'Halima absente' } });
    expect(ligne(r.body.data, 'Maison Halima')).toMatchObject({ charge: 60, ramene: 60, livre: 0 });
    expect(await physique()).toBe(avant + 60);
    expect((await api('post', `/tournees/${tournee.code}/retour`, usine.token, { uuid: u })).body.deja_enregistre).toBe(true);
  });

  test('tournée de réservations : adresse dans le détail ; livrée en entier → « livrée »', async () => {
    const resa = await Reservation.create({ nom_prenom: 'Awa Issa', telephone: '90000000', adresse: 'Koubia', prix_unitaire: 350, qte: 50, date_livraison: aujourdhui(), is_livre: false, user: usine.user.id });
    const bon = await stockEau.creerBon({ origine_type: 'reservation', origine_id: resa.id, beneficiaire: 'Awa Issa', quantite: 50, id_user: usine.user.id });
    const t = await creerTourneeSansBonus({ type: 'reservation', ids_bons: [bon.id], livreur: 'Moussa', id_user: usine.user.id });
    const d = (await api('get', `/tournees/${t.code}`, usine.token)).body.data;
    expect(d.lignes[0]).toMatchObject({ client: 'Awa Issa', adresse: 'Koubia', reference: `Réservation n° ${resa.id}` });
    await api('post', `/tournees/${t.code}/depart`, usine.token, { uuid: uuid() });
    await api('post', `/tournees/${t.code}/retour`, usine.token, { uuid: uuid(), ramenes: { [d.lignes[0].id]: 0 } });
    expect(await resa.reload()).toMatchObject({ is_livre: true, nom_livreur: 'Moussa' });
  });
});

describe('liste du jour', () => {
  test('à charger, à rentrer (sachets chargés), en retard si partie un jour d’avant', async () => {
    let r = await api('get', '/tournees', gestionnaire.token);
    expect(r.body.a_charger).toEqual([expect.objectContaining({ code: tournee.code, clients: 2, sachets: 160, livreur: 'Issa Moussa', en_retard: false })]);
    expect(r.body.a_rentrer).toEqual([]);

    await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid() });
    await (await Tournee.findByPk(tournee.id)).update({ date_tournee: ajouterJours(aujourdhui(), -1) });
    r = await api('get', '/tournees', usine.token);
    expect(r.body.a_charger).toEqual([]);
    expect(r.body.a_rentrer).toEqual([expect.objectContaining({ code: tournee.code, sachets: 160, en_retard: true })]);
  });
});

describe('« Mes opérations » : une ligne par départ et par retour de tournée', () => {
  test('au lieu d’une ligne par client', async () => {
    await api('post', `/tournees/${tournee.code}/depart`, usine.token, { uuid: uuid() });
    const d = (await api('get', `/tournees/${tournee.code}`, usine.token)).body.data;
    await api('post', `/tournees/${tournee.code}/retour`, usine.token, {
      uuid: uuid(), ramenes: { [ligne(d, 'Boutique Ali').id]: 0, [ligne(d, 'Maison Halima').id]: 60 },
    });
    const ops = (await api('get', '/mes-operations', usine.token)).body.data;
    expect(ops).toHaveLength(2);
    const depart = ops.find(o => o.type === 'depart_tournee');
    const retour = ops.find(o => o.type === 'retour_tournee');
    expect(depart).toMatchObject({ quantite: 160, motif: '2 client(s)', tournee: { code: tournee.code, code_affiche: stockEau.formaterCode(tournee.code) } });
    expect(retour).toMatchObject({ quantite: 60 });
  });
});

describe('droits', () => {
  test('gestionnaire : lecture seule ; jeton revendeur refusé', async () => {
    const r = await api('post', `/tournees/${tournee.code}/depart`, gestionnaire.token, { uuid: uuid() });
    expect(r.status).toBe(403);
    expect((await Tournee.findByPk(tournee.id)).statut).toBe('preparee');
    const { token } = await connecterMobile();
    expect((await api('get', '/tournees', token)).status).toBe(403);
  });
});
