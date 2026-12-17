// Étape 3, fonctionnalité 1 : tournées de livraison (services/tournees.js) — création (prévu = reste du bon, rien ne
// bouge), refus (autre type, rien à livrer, déjà sur une feuille non rentrée), départ (tout par défaut, ligne baissée
// ou à 0, dépassement refusé, double envoi), retour (ligne par ligne, stock remonté, bon resté ouvert), annulation,
// livreur, numéro unique parmi les bons et les tournées.
const crypto = require('crypto');
const { viderBase, creerUtilisateur, db, fermer, creerTourneeSansBonus } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const tournees = require('../../services/tournees');

const { MouvementStock, StockSachetEntree, Tournee } = db;

let usine;
let bonA;
let bonB;
let bonC;

const bon = (origine_type, quantite, beneficiaire) =>
  stockEau.creerBon({ origine_type, origine_id: 1, beneficiaire, quantite, id_user: usine.id });
const physique = async () => (await stockEau.calculerStocks()).physique;
const ligneDe = (tournee, b) => tournee.lignes.find(l => l.id_bon === b.id);

beforeEach(async () => {
  await viderBase();
  usine = await creerUtilisateur('usine');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  bonA = await bon('commande', 100, 'Boutique Ali');
  bonB = await bon('commande', 60, 'Maison Halima');
  bonC = await bon('commande', 40, 'Mosquée Zinder');
});

afterEach(() => jest.restoreAllMocks());

afterAll(fermer);

const creer = (ids = [bonA.id, bonB.id], extra = {}) =>
  creerTourneeSansBonus({ type: 'commande', ids_bons: ids, livreur: 'Issa Moussa', id_user: usine.id, ...extra });

describe('création (impression de la feuille)', () => {
  test('préparée, prévu = reste de chaque bon, numéro à 10 chiffres ; le stock ne bouge pas', async () => {
    await stockEau.enlever({ id_bon: bonA.id, quantite: 30, id_user: usine.id }); // client venu à l'usine
    const avant = await physique();
    const t = await creer();
    expect(t).toMatchObject({ type: 'commande', statut: 'preparee', livreur: 'Issa Moussa', date_tournee: aujourdhui() });
    expect(t.code).toMatch(/^\d{10}$/);
    expect(ligneDe(t, bonA).quantite_prevue).toBe(70);
    expect(ligneDe(t, bonB).quantite_prevue).toBe(60);
    expect(await physique()).toBe(avant);
    expect(tournees.totaux(t)).toMatchObject({ lignes: 2, prevu: 130, charge: 0, ramene: 0, livre: 0 });
  });

  test('livreur obligatoire, au moins un bon', async () => {
    await expect(creer([bonA.id], { livreur: '  ' })).rejects.toThrow('nom du livreur');
    await expect(creer([])).rejects.toThrow('au moins un bon');
  });

  test('refus : bon d’un autre type, bon sans rien à livrer, bon annulé', async () => {
    const vente = await bon('vente', 10, 'Client caisse');
    await expect(creer([vente.id])).rejects.toThrow('n\'est pas un bon de commande');
    await stockEau.enlever({ id_bon: bonC.id, quantite: 40, id_user: usine.id });
    await expect(creer([bonC.id])).rejects.toThrow('plus rien à livrer');
    await stockEau.annulerBon(bonB.id);
    await expect(creer([bonB.id])).rejects.toThrow('plus rien à livrer');
  });

  test('un bon sur une seule feuille non rentrée à la fois ; libre après le retour ou l’annulation', async () => {
    const t1 = await creer([bonA.id]);
    await expect(creer([bonA.id, bonC.id])).rejects.toThrow(`déjà sur la feuille n° ${stockEau.formaterCode(t1.code)}`);
    expect((await tournees.bonsDisponibles('commande')).map(b => b.id)).toEqual([bonB.id, bonC.id]);

    await tournees.annulerTournee({ id_tournee: t1.id, motif: 'feuille mal imprimée', id_user: usine.id });
    const t2 = await creer([bonA.id, bonB.id]);
    await tournees.depart({ id_tournee: t2.id, quantites: { [ligneDe(t2, bonB).id]: 0 }, id_user: usine.id });
    await expect(creer([bonB.id])).rejects.toThrow('pas encore rentrée'); // laissé à l'usine, mais sur la feuille partie
    // Commande (bonus F4) : tout revient → le bon est de nouveau entier et repart
    await tournees.retour({ id_tournee: t2.id, ramenes: { [ligneDe(t2, bonA).id]: 100 }, id_user: usine.id });
    const t3 = await creer([bonA.id]);
    expect(t3.lignes[0].quantite_prevue).toBe(100);
  });
});

describe('départ (chargement)', () => {
  test('par défaut tout le prévu : chaque bon est retiré, mouvements rattachés à la tournée, stock en baisse', async () => {
    const t = await creer();
    const avant = await physique();
    const { tournee, dejaEnregistre } = await tournees.depart({ id_tournee: t.id, id_user: usine.id, source: 'mobile' });
    expect(dejaEnregistre).toBe(false);
    expect(tournee).toMatchObject({ statut: 'partie', id_user_depart: usine.id });
    expect(tournee.date_depart).not.toBeNull();
    expect(ligneDe(tournee, bonA).quantite_chargee).toBe(100);
    expect(await physique()).toBe(avant - 160);
    const mouvements = await MouvementStock.findAll({ where: { id_tournee: t.id } });
    expect(mouvements.map(m => [m.type, m.quantite, m.source])).toEqual([['enlevement', -100, 'mobile'], ['enlevement', -60, 'mobile']]);
    expect((await bonA.reload()).statut).toBe('solde');
  });

  test('commande : ligne entière ou 0 (bonus F4) ; tout à 0 refusé', async () => {
    const t = await creer();
    const la = ligneDe(t, bonA).id;
    const lb = ligneDe(t, bonB).id;
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [la]: 101 }, id_user: usine.id })).rejects.toThrow('chargez toute la ligne (100 sachets) ou 0');
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [la]: 80 }, id_user: usine.id })).rejects.toThrow('chargez toute la ligne (100 sachets) ou 0');
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [la]: 0, [lb]: 0 }, id_user: usine.id })).rejects.toThrow('Rien à charger');
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [la]: 2.5 }, id_user: usine.id })).rejects.toThrow('nombre entier');
    expect((await Tournee.findByPk(t.id)).statut).toBe('preparee'); // rien n'a bougé

    const { tournee } = await tournees.depart({ id_tournee: t.id, quantites: { [la]: 100, [lb]: 0 }, id_user: usine.id });
    expect(ligneDe(tournee, bonA).quantite_chargee).toBe(100);
    expect(ligneDe(tournee, bonB).quantite_chargee).toBe(0);
    expect((await bonA.reload()).statut).toBe('solde');
    expect((await bonB.reload()).statut).toBe('ouvert');
  });

  test('réservation : ligne baissée possible ; dépassement du reste refusé', async () => {
    const r = await bon('reservation', 100, 'Famille Sani');
    const t = await creerTourneeSansBonus({ type: 'reservation', ids_bons: [r.id], livreur: 'Issa Moussa', id_user: usine.id });
    const l = t.lignes[0].id;
    await expect(tournees.depart({ id_tournee: t.id, quantites: { [l]: 101 }, id_user: usine.id })).rejects.toThrow('il ne reste que 100');
    const { tournee } = await tournees.depart({ id_tournee: t.id, quantites: { [l]: 80 }, id_user: usine.id });
    expect(tournee.lignes[0].quantite_chargee).toBe(80);
    expect((await r.reload()).statut).toBe('partiel');
  });

  test('bon retiré à l’usine entre l’impression et le départ : réservation = au plus le reste ; commande = refusée (0)', async () => {
    const r = await bon('reservation', 100, 'Famille Sani');
    const tr = await creerTourneeSansBonus({ type: 'reservation', ids_bons: [r.id], livreur: 'Issa Moussa', id_user: usine.id });
    await stockEau.enlever({ id_bon: r.id, quantite: 30, id_user: usine.id });
    expect((await tournees.depart({ id_tournee: tr.id, id_user: usine.id })).tournee.lignes[0].quantite_chargee).toBe(70);

    const t = await creer([bonA.id, bonB.id]);
    await stockEau.enlever({ id_bon: bonA.id, quantite: 30, id_user: usine.id });
    await expect(tournees.depart({ id_tournee: t.id, id_user: usine.id })).rejects.toThrow('il ne reste que 70 sachet(s) sur ce bon (retiré en partie à l’usine) : mettez 0');
    const { tournee } = await tournees.depart({ id_tournee: t.id, quantites: { [ligneDe(t, bonA).id]: 0 }, id_user: usine.id });
    expect(ligneDe(tournee, bonA).quantite_chargee).toBe(0);
    expect(ligneDe(tournee, bonB).quantite_chargee).toBe(60);
  });

  test('double envoi : même numéro = déjà enregistré, rien de plus ; autre numéro = refusé (déjà partie)', async () => {
    const t = await creer();
    const uuid = crypto.randomUUID();
    await tournees.depart({ id_tournee: t.id, id_user: usine.id, uuid });
    const avant = await physique();
    const r = await tournees.depart({ id_tournee: t.id, id_user: usine.id, uuid });
    expect(r.dejaEnregistre).toBe(true);
    expect(await physique()).toBe(avant);
    await expect(tournees.depart({ code: t.code, id_user: usine.id, uuid: crypto.randomUUID() })).rejects.toThrow('déjà partie');
  });
});

describe('retour', () => {
  test('ligne par ligne : stock remonté, livré = chargé − ramené, bon pas livré resté ouvert ; commande : tout ou rien', async () => {
    const t = await creer();
    await tournees.depart({ id_tournee: t.id, id_user: usine.id });
    const avant = await physique();
    await expect(tournees.retour({ code: t.code, ramenes: { [ligneDe(t, bonA).id]: 0, [ligneDe(t, bonB).id]: 25 }, id_user: usine.id }))
      .rejects.toThrow('pas de retour partiel pour une commande — 0 si tout est livré, 60 si tout revient');
    const { tournee } = await tournees.retour({
      code: t.code,
      ramenes: { [ligneDe(t, bonA).id]: 0, [ligneDe(t, bonB).id]: 60 },
      id_user: usine.id,
      commentaire: 'Halima absente l’après-midi',
    });
    expect(tournee).toMatchObject({ statut: 'rentree', id_user_retour: usine.id, commentaire_retour: 'Halima absente l’après-midi' });
    expect(await physique()).toBe(avant + 60);
    expect(tournees.totaux(tournee)).toMatchObject({ prevu: 160, charge: 160, ramene: 60, livre: 100 });
    expect((await bonA.reload()).statut).toBe('solde');
    const b = await bonB.reload();
    expect(b.statut).toBe('ouvert');
    expect(stockEau.resteBon(b)).toBe(60);
    const m = await MouvementStock.findOne({ where: { id_tournee: t.id, type: 'retour' } });
    expect(m).toMatchObject({ quantite: 60, id_bon: bonB.id });
    expect(m.motif).toContain(`Retour de la tournée n° ${stockEau.formaterCode(t.code)}`);
  });

  test('chaque ligne chargée doit être indiquée (0 si tout est livré) ; ramené > chargé refusé ; ligne à 0 ignorée', async () => {
    const t = await creer();
    const la = ligneDe(t, bonA).id;
    const lb = ligneDe(t, bonB).id;
    await tournees.depart({ id_tournee: t.id, quantites: { [lb]: 0 }, id_user: usine.id });
    await expect(tournees.retour({ id_tournee: t.id, ramenes: {}, id_user: usine.id })).rejects.toThrow('indiquez ce qui revient');
    await expect(tournees.retour({ id_tournee: t.id, ramenes: { [la]: 101 }, id_user: usine.id })).rejects.toThrow('101 ramené(s) pour 100 chargé(s)');
    const { tournee } = await tournees.retour({ id_tournee: t.id, ramenes: { [la]: 100 }, id_user: usine.id });
    expect(ligneDe(tournee, bonB).quantite_ramenee).toBe(0);
  });

  test('retour avant le départ, ou deux fois : refusé ; même numéro : déjà enregistré', async () => {
    const t = await creer([bonA.id]);
    const ligne = t.lignes[0].id;
    await expect(tournees.retour({ id_tournee: t.id, ramenes: { [ligne]: 0 }, id_user: usine.id })).rejects.toThrow('pas encore partie');
    await tournees.depart({ id_tournee: t.id, id_user: usine.id });
    const uuid = crypto.randomUUID();
    await tournees.retour({ id_tournee: t.id, ramenes: { [ligne]: 100 }, id_user: usine.id, uuid });
    const avant = await physique();
    expect((await tournees.retour({ id_tournee: t.id, ramenes: { [ligne]: 100 }, id_user: usine.id, uuid })).dejaEnregistre).toBe(true);
    expect(await physique()).toBe(avant);
    await expect(tournees.retour({ id_tournee: t.id, ramenes: { [ligne]: 100 }, id_user: usine.id })).rejects.toThrow('déjà rentrée');
  });
});

describe('annulation et livreur', () => {
  test('annulation : préparée seulement, motif obligatoire ; partie refusée (enregistrer le retour)', async () => {
    const t = await creer();
    await expect(tournees.annulerTournee({ id_tournee: t.id, motif: '', id_user: usine.id })).rejects.toThrow('motif');
    await tournees.depart({ id_tournee: t.id, id_user: usine.id });
    await expect(tournees.annulerTournee({ id_tournee: t.id, motif: 'erreur', id_user: usine.id })).rejects.toThrow('Enregistrez son retour');
  });

  test('livreur modifiable jusqu’au départ', async () => {
    const t = await creer();
    expect((await tournees.modifierLivreur({ id_tournee: t.id, livreur: 'Moussa Adamou' })).livreur).toBe('Moussa Adamou');
    await tournees.depart({ id_tournee: t.id, id_user: usine.id });
    await expect(tournees.modifierLivreur({ id_tournee: t.id, livreur: 'Autre' })).rejects.toThrow('déjà partie');
  });

  test('tournée introuvable par son numéro', async () => {
    await expect(tournees.trouverTournee('0000000000')).rejects.toThrow('Tournée introuvable');
  });
});

describe('numéro unique parmi les bons et les tournées', () => {
  test('un numéro déjà pris par une tournée n’est pas redonné à un bon (et inversement)', async () => {
    const t = await creer([bonA.id]);
    const pris = Number(t.code);
    const libre = (pris + 1) % 1e10;
    const tirage = jest.spyOn(crypto, 'randomInt').mockReturnValueOnce(pris).mockReturnValueOnce(Number(bonB.code)).mockReturnValueOnce(libre);
    const nouveau = await bon('reservation', 10, 'Réservation test');
    expect(nouveau.code).toBe(String(libre).padStart(10, '0'));
    expect(tirage).toHaveBeenCalledTimes(3);
  });
});
