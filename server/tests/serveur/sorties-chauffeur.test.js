// Sorties chauffeur, fonctionnalité 1 : règles (services/sortiesChauffeur.js) — autorisation (bon sans bonus),
// modification (même bon), annulation, chargement en totalité le jour de la sortie, retour (stock, bon clôturé),
// bon refusé hors du parcours de la sortie. Sans écran.
const { viderBase, creerUtilisateur, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const sc = require('../../services/sortiesChauffeur');
const STOCK = require('../../config/stock');

const { SortieChauffeur, BonEnlevement, MouvementStock, StockSachetEntree } = db;

let admin;
let usine;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await creerUtilisateur('admin');
  usine = await creerUtilisateur('usine');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

const refuse = (promesse, extrait) => expect(promesse).rejects.toThrow(extrait);
const stocks = () => stockEau.calculerStocks();
const bonDe = sortie => BonEnlevement.findByPk(sortie.id_bon);

const nouvelle = (extra = {}) => sc.creer({ quantite: 1000, chauffeur: '  Issa   Moussa ', immatriculation: ' AB 1234 ', id_user: admin.id, ...extra });

describe('autorisation', () => {
  test('crée la sortie du jour et un bon « sortie » de la quantité, sans bonus ; le stock est engagé', async () => {
    const s = await nouvelle();
    expect(s.statut).toBe('autorisee');
    expect(s.date_sortie).toBe(aujourdhui());
    expect(s.chauffeur).toBe('Issa Moussa');
    expect(s.immatriculation).toBe('AB 1234');

    const bon = await bonDe(s);
    expect(bon).toMatchObject({ origine_type: 'sortie', origine_id: s.id, quantite_due: 1000, bonus: 0, statut: 'ouvert' });
    expect(bon.beneficiaire).toBe('Issa Moussa (sortie chauffeur, AB 1234)');
    expect((await stocks()).engage).toBe(1000);
    expect((await sc.trouverParCode(bon.code)).id).toBe(s.id);
  });

  test('plusieurs sorties le même jour, même chauffeur : pas de limite', async () => {
    await nouvelle();
    await nouvelle({ quantite: 300 });
    expect(await SortieChauffeur.count()).toBe(2);
  });

  test('refus : quantité, chauffeur, immatriculation, ancien système de stock', async () => {
    await refuse(nouvelle({ quantite: 0 }), 'supérieur à 0');
    await refuse(nouvelle({ quantite: '12.5' }), 'nombre entier');
    await refuse(nouvelle({ chauffeur: '  ' }), 'nom du chauffeur est obligatoire');
    await refuse(nouvelle({ immatriculation: '' }), 'immatriculation du véhicule est obligatoire');
    STOCK.bonsActifs = false;
    await refuse(nouvelle(), 'nouveau suivi du stock');
    expect(await SortieChauffeur.count()).toBe(0);
  });
});

describe('modification et annulation (avant chargement)', () => {
  test('modifier : même bon, nouvelle quantité, nouveau chauffeur', async () => {
    const s = await nouvelle();
    const codeAvant = (await bonDe(s)).code;
    await sc.modifier({ id_sortie: s.id, quantite: 900, chauffeur: 'Ali', immatriculation: 'CD 99' });
    await s.reload();
    const bon = await bonDe(s);
    expect(s.quantite).toBe(900);
    expect(bon.code).toBe(codeAvant);
    expect(bon.quantite_due).toBe(900);
    expect(bon.beneficiaire).toBe('Ali (sortie chauffeur, CD 99)');
    expect(await BonEnlevement.count()).toBe(1);
  });

  test('annuler : bon annulé, plus rien d’engagé ; ensuite plus de modification ni de chargement', async () => {
    const s = await nouvelle();
    await sc.annuler({ id_sortie: s.id, motif: 'chauffeur absent', id_user: admin.id });
    await s.reload();
    expect(s).toMatchObject({ statut: 'annulee', motif_annulation: 'chauffeur absent', id_user_annulation: admin.id });
    expect((await bonDe(s)).statut).toBe('annule');
    expect((await stocks()).engage).toBe(0);
    await refuse(sc.modifier({ id_sortie: s.id, quantite: 10, chauffeur: 'A', immatriculation: 'B' }), 'elle est annulée');
    await refuse(sc.charger({ id_sortie: s.id, id_user: usine.id }), 'elle est annulée');
  });

  test('après le chargement : plus de modification ni d’annulation', async () => {
    const s = await nouvelle();
    await sc.charger({ id_sortie: s.id, id_user: usine.id });
    await refuse(sc.modifier({ id_sortie: s.id, quantite: 10, chauffeur: 'A', immatriculation: 'B' }), 'elle est déjà chargée');
    await refuse(sc.annuler({ id_sortie: s.id, id_user: admin.id }), 'elle est déjà chargée');
  });
});

describe('chargement (usine)', () => {
  test('par le code du bon : tout le bon est retiré, le stock physique baisse', async () => {
    const s = await nouvelle();
    const avant = await stocks();
    await sc.charger({ code: (await bonDe(s)).code, id_user: usine.id });
    await s.reload();
    expect(s).toMatchObject({ statut: 'chargee', id_user_chargement: usine.id });
    expect((await bonDe(s)).statut).toBe('solde');
    const apres = await stocks();
    expect(avant.physique - apres.physique).toBe(1000);
    expect(apres.engage).toBe(0);
  });

  test('refus : deux fois, code inconnu ou d’un autre bon, sortie d’un jour passé', async () => {
    const s = await nouvelle();
    await sc.charger({ id_sortie: s.id, id_user: usine.id });
    await refuse(sc.charger({ id_sortie: s.id, id_user: usine.id }), 'déjà été chargée');
    await refuse(sc.charger({ code: '0000000000', id_user: usine.id }), 'introuvable');

    const bonVente = await stockEau.creerBon({ origine_type: 'vente', quantite: 5, id_user: admin.id });
    await refuse(sc.charger({ code: bonVente.code, id_user: usine.id }), 'Bon de sortie chauffeur introuvable');

    const hier = await nouvelle();
    await hier.update({ date_sortie: '2026-01-02' });
    await refuse(sc.charger({ id_sortie: hier.id, id_user: usine.id }), 'prévue le 02/01/2026');
  });

  test('le bon ne se retire pas par l’écran Retrait ordinaire (ni en partie)', async () => {
    const s = await nouvelle();
    const bon = await bonDe(s);
    await refuse(stockEau.enlever({ code: bon.code, quantite: 100, id_user: usine.id }), 'Sorties chauffeur');
    await refuse(stockEau.enlever({ code: bon.code, quantite: 1000, id_user: usine.id }), 'Sorties chauffeur');
    expect((await bonDe(s)).quantite_enlevee).toBe(0);
  });
});

describe('retour (usine)', () => {
  async function chargee(quantite = 1000) {
    const s = await nouvelle({ quantite });
    await sc.charger({ id_sortie: s.id, id_user: usine.id });
    return s;
  }

  test('ramène 500 : ils rentrent en stock, consommé 500, bon clôturé (rien d’engagé)', async () => {
    const s = await chargee();
    const avant = await stocks();
    await sc.enregistrerRetour({ id_sortie: s.id, ramene: 500, commentaire: ' rentré à 18 h ', id_user: usine.id });
    await s.reload();
    expect(s).toMatchObject({ statut: 'rentree', ramene: 500, commentaire_retour: 'rentré à 18 h', id_user_retour: usine.id });
    expect(sc.consomme(s)).toBe(500);
    expect((await bonDe(s)).statut).toBe('cloture');
    const apres = await stocks();
    expect(apres.physique - avant.physique).toBe(500);
    expect(apres.engage).toBe(0);
    const retour = await MouvementStock.findOne({ where: { id_bon: s.id_bon, type: 'retour' } });
    expect(retour.quantite).toBe(500);
  });

  test('ramène 0 (tout vendu) ou tout (rien vendu), par le code du bon', async () => {
    const a = await chargee(200);
    await sc.enregistrerRetour({ id_sortie: a.id, ramene: 0, id_user: usine.id });
    expect(sc.consomme(await a.reload())).toBe(200);
    expect(await MouvementStock.count({ where: { id_bon: a.id_bon, type: 'retour' } })).toBe(0);

    const b = await chargee(300);
    await sc.enregistrerRetour({ code: (await bonDe(b)).code, ramene: 300, id_user: usine.id });
    expect(sc.consomme(await b.reload())).toBe(0);
  });

  test('refus : avant le chargement, plus que le chargé, deux fois, quantité invalide', async () => {
    const autorisee = await nouvelle();
    await refuse(sc.enregistrerRetour({ id_sortie: autorisee.id, ramene: 0, id_user: usine.id }), 'pas encore chargée');

    const s = await chargee();
    await refuse(sc.enregistrerRetour({ id_sortie: s.id, ramene: 1001, id_user: usine.id }), 'ne peut pas en ramener 1');
    await refuse(sc.enregistrerRetour({ id_sortie: s.id, ramene: '', id_user: usine.id }), 'nombre entier');
    await sc.enregistrerRetour({ id_sortie: s.id, ramene: 10, id_user: usine.id });
    await refuse(sc.enregistrerRetour({ id_sortie: s.id, ramene: 10, id_user: usine.id }), 'retour est déjà enregistré');
  });

  test('les sachets ne se ramènent pas par l’écran Retrait ordinaire', async () => {
    const s = await chargee();
    await refuse(stockEau.retourner({ id_bon: s.id_bon, quantite: 10, id_user: usine.id }), 'retour de la sortie');
  });
});

describe('liste', () => {
  test('sorties du jour, filtre par statut, avec leur bon', async () => {
    const a = await nouvelle();
    const b = await nouvelle({ quantite: 50 });
    await sc.charger({ id_sortie: b.id, id_user: usine.id });
    const toutes = await sc.liste({ date: aujourdhui() });
    expect(toutes.map(s => s.id)).toEqual([b.id, a.id]);
    expect(toutes[0].bon.code).toHaveLength(10);
    expect((await sc.liste({ statut: 'autorisee' })).map(s => s.id)).toEqual([a.id]);
    expect((await sc.liste({ statut: ['chargee', 'rentree'] })).map(s => s.id)).toEqual([b.id]);
  });
});
