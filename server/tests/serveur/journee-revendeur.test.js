// Étape 1 bis, fonctionnalité 1 : règles de la journée du revendeur (services/journeeRevendeur.js) —
// demande (plusieurs chargements par jour depuis le 2026-12-12), validation (bon du total), modification, annulation, chargement en totalité, reste à vendre,
// vérification des ventes, retour du soir (dette, anomalie, stock, bon clôturé). Sans écran.
const { viderBase, creerUtilisateur, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');

const { JourneeRevendeur, ChargementRevendeur, RetourRevendeur, BonEnlevement, VenteTmp, ClientTmp, StockSachetEntree } = db;

let revendeur;
let gestionnaire;
let usine;
let client;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  revendeur = await creerUtilisateur('revendeur');
  gestionnaire = await creerUtilisateur('gestionnaire');
  usine = await creerUtilisateur('usine');
  // Client saisi sur le téléphone : les ventes du téléphone (ventes_tmp) pointent vers clients_tmp
  client = await ClientTmp.create({ nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Rejette avec une ErreurJournee (ou ErreurStock) dont le message contient `extrait`
async function refuse(promesse, extrait) {
  await expect(promesse).rejects.toThrow(extrait);
}

const physique = async () => (await stockEau.calculerStocks()).physique;
const engage = async () => (await stockEau.calculerStocks()).engage;

// Vente saisie sur le téléphone du revendeur (reçue par le serveur)
function venteTelephone(quantite, date = aujourdhui()) {
  return VenteTmp.create({ type_vente: 'livrer', quantite, type_paiement: 'total', montant: quantite * 25, prix_unitaire: 25, date_vente: date, id_client: client.id, user: revendeur.id });
}

// Parcours du matin : demande 1000, validée 1000 + bonus 40, chargée
async function journeeChargee({ quantite = 1000, bonus = 40 } = {}) {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite, uuid: null, source: 'mobile' });
  await jr.valider({ id_chargement: chargement.id, quantite, bonus, id_user: gestionnaire.id });
  await jr.charger({ id_chargement: chargement.id, id_user: usine.id });
  return chargement.reload();
}

// Clôture (la vraie clôture avec remise d'argent arrive aux fonctionnalités 4 et 5)
async function cloturer() {
  await JourneeRevendeur.update({ statut: 'cloturee', cloture_par: 'revendeur', date_cloture: new Date() }, { where: { id_user: revendeur.id } });
  return JourneeRevendeur.findOne({ where: { id_user: revendeur.id } });
}

describe('demande', () => {
  test('crée la journée du jour et une demande « demandee »', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000, source: 'mobile' });
    const journee = await JourneeRevendeur.findOne();
    expect(journee).toMatchObject({ id_user: revendeur.id, date_journee: aujourdhui(), statut: 'ouverte' });
    expect(chargement).toMatchObject({ id_journee: journee.id, quantite_demandee: 1000, statut: 'demandee', source_demande: 'mobile', id_user_demande: revendeur.id });
  });

  test('même uuid renvoyé : une seule demande', async () => {
    const uuid = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
    await jr.demander({ id_revendeur: revendeur.id, quantite: 1000, uuid });
    const r = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000, uuid });
    expect(r.dejaEnregistre).toBe(true);
    expect(await ChargementRevendeur.count()).toBe(1);
  });

  test('demande en cours (en attente ou validée) : pas de deuxième demande ; possible de nouveau après annulation', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite: 500 }), 'déjà une demande en attente de validation');
    await jr.annulerDemande({ id_chargement: chargement.id, id_revendeur: revendeur.id });
    const { chargement: c2 } = await jr.demander({ id_revendeur: revendeur.id, quantite: 500 });
    await jr.valider({ id_chargement: c2.id, quantite: 500, bonus: 20, id_user: gestionnaire.id });
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite: 300 }), 'faites d’abord charger le bon');
    expect(await ChargementRevendeur.count()).toBe(2);
  });

  test('demande de secours saisie sur le web par le gestionnaire', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 800, source: 'web', id_user: gestionnaire.id });
    expect(chargement).toMatchObject({ source_demande: 'web', id_user_demande: gestionnaire.id });
  });

  test.each([['0', 0], ['négative', -5], ['décimale', 2.5], ['vide', '']])('quantité %s : refusée', async (_l, quantite) => {
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite }), 'entier positif');
  });

  test('un utilisateur qui n\'est pas revendeur : refusé', async () => {
    await refuse(jr.demander({ id_revendeur: gestionnaire.id, quantite: 100 }), 'Revendeur introuvable');
  });

  test('journée clôturée : plus de demande', async () => {
    await journeeChargee();
    await cloturer();
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite: 100 }), 'clôturée');
  });

  test('le revendeur modifie ou annule sa demande tant qu\'elle n\'est pas validée', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.modifierDemande({ id_chargement: chargement.id, id_revendeur: revendeur.id, quantite: 1200 });
    expect((await chargement.reload()).quantite_demandee).toBe(1200);
    await jr.valider({ id_chargement: chargement.id, quantite: 1200, bonus: 48, id_user: gestionnaire.id });
    await refuse(jr.modifierDemande({ id_chargement: chargement.id, id_revendeur: revendeur.id, quantite: 900 }), 'déjà été validée');
    await refuse(jr.annulerDemande({ id_chargement: chargement.id, id_revendeur: revendeur.id }), 'déjà été validée');
  });

  test('un revendeur ne touche pas à la demande d\'un autre', async () => {
    const autre = await creerUtilisateur('revendeur');
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await refuse(jr.annulerDemande({ id_chargement: chargement.id, id_revendeur: autre.id }), 'introuvable');
  });
});

// Plusieurs chargements par jour (décisions du 2026-12-12) : nouvelle demande quand tout le chargé est vendu
describe('plusieurs chargements dans la journée', () => {
  test('chargé et pas tout vendu : nouvelle demande refusée ; tout vendu : acceptée', async () => {
    await journeeChargee({ quantite: 1000, bonus: 40 });
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite: 500 }), 'Il vous reste 1');
    await venteTelephone(999);
    await refuse(jr.demander({ id_revendeur: revendeur.id, quantite: 500 }), 'Il vous reste 1 sachet(s)');
    await venteTelephone(1);
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 500 });
    expect(chargement.statut).toBe('demandee');
    expect(await JourneeRevendeur.count()).toBe(1); // même journée

    // Le deuxième chargement s'ajoute : chargé et bonus = sommes, les ventes repartent
    await jr.valider({ id_chargement: chargement.id, quantite: 500, bonus: 20, id_user: gestionnaire.id });
    await jr.charger({ id_chargement: chargement.id, id_user: usine.id });
    const e = await jr.etat(revendeur.id);
    expect(e).toMatchObject({ charge: 1500, bonus: 60, vendu: 1000, resteAVendre: 500 });
    expect(jr.motifRefusDemande(e)).toContain('Il vous reste 500');
    await jr.verifierVente({ id_revendeur: revendeur.id, quantite: 500 });
  });

  test('pas de limite au nombre de demandes ; sans demande ni chargement : rien à redire', async () => {
    expect(jr.motifRefusDemande(await jr.etat(revendeur.id))).toBeNull();
    for (let i = 0; i < 3; i++) {
      await journeeChargee({ quantite: 100, bonus: 4 });
      await venteTelephone(100);
    }
    expect(await ChargementRevendeur.count({ where: { statut: 'chargee' } })).toBe(3);
    expect(jr.motifRefusDemande(await jr.etat(revendeur.id))).toBeNull();
  });

  test('retour du soir sur deux chargements : dette sur le total, sachets remis, les deux bons clôturés', async () => {
    const c1 = await journeeChargee({ quantite: 1000, bonus: 40 });
    await venteTelephone(1000);
    const c2 = await journeeChargee({ quantite: 500, bonus: 20 });
    await venteTelephone(300);
    const journee = await cloturer();
    // attendu = 1500 − 1300 = 200 ; ramené 190 → dette 10 ; bonus ramené 60 / 60
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 190, bonus_ramene: 60, bonus_correct: true, id_user: usine.id });
    expect(retour).toMatchObject({ charge: 1500, bonus_charge: 60, vendu: 1300, ramene: 190, manque_sachets: 10, dette: 10, anomalie: false });
    // 5000 − 1040 − 520 + 250
    expect(await physique()).toBe(3690);
    expect((await BonEnlevement.findByPk(c1.id_bon)).statut).toBe('cloture');
    expect((await BonEnlevement.findByPk(c2.id_bon)).statut).toBe('cloture');
    expect(await engage()).toBe(0);
  });
});

describe('validation, modification, annulation', () => {
  test('validation : un bon « revendeur » du total demande + bonus ; il compte dans le stock engagé', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    await chargement.reload();
    expect(chargement).toMatchObject({ statut: 'validee', quantite: 1000, bonus: 40, id_user_validation: gestionnaire.id });
    const bon = await BonEnlevement.findByPk(chargement.id_bon);
    expect(bon).toMatchObject({ origine_type: 'revendeur', origine_id: chargement.id, quantite_due: 1040, statut: 'ouvert' });
    expect(await engage()).toBe(1040);
    expect(await physique()).toBe(5000);
  });

  test('avant la bascule : validation sans bon', async () => {
    STOCK.bonsActifs = false;
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    expect((await chargement.reload()).id_bon).toBeNull();
    expect(await BonEnlevement.count()).toBe(0);
  });

  test('modification avant chargement (900 + 38) : le bon suit', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    await jr.modifier({ id_chargement: chargement.id, quantite: 900, bonus: 38, id_user: gestionnaire.id });
    await chargement.reload();
    expect(chargement).toMatchObject({ quantite: 900, bonus: 38 });
    expect((await BonEnlevement.findByPk(chargement.id_bon)).quantite_due).toBe(938);
  });

  test('modification refusée après chargement', async () => {
    const chargement = await journeeChargee();
    await refuse(jr.modifier({ id_chargement: chargement.id, quantite: 500, bonus: 20, id_user: gestionnaire.id }), 'déjà fait');
  });

  test('annulation avant chargement : demande et bon annulés, plus rien d\'engagé', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    await jr.annuler({ id_chargement: chargement.id, id_user: gestionnaire.id, motif: 'revendeur absent' });
    await chargement.reload();
    expect(chargement).toMatchObject({ statut: 'annulee', motif_annulation: 'revendeur absent' });
    expect((await BonEnlevement.findByPk(chargement.id_bon)).statut).toBe('annule');
    expect(await engage()).toBe(0);
  });

  test('annulation refusée après chargement', async () => {
    const chargement = await journeeChargee();
    await refuse(jr.annuler({ id_chargement: chargement.id, id_user: gestionnaire.id }), 'déjà fait');
  });

  test.each([['quantité 0', 0, 40], ['bonus négatif', 1000, -1], ['bonus décimal', 1000, 1.5]])('validation refusée : %s', async (_l, quantite, bonus) => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await refuse(jr.valider({ id_chargement: chargement.id, quantite, bonus, id_user: gestionnaire.id }), 'entier');
  });
});

describe('chargement', () => {
  test('le bon est retiré en totalité : le stock sort de 1 040, plus rien d\'engagé', async () => {
    const chargement = await journeeChargee();
    expect(chargement).toMatchObject({ statut: 'chargee', id_user_chargement: usine.id });
    const bon = await BonEnlevement.findByPk(chargement.id_bon);
    expect(bon).toMatchObject({ quantite_enlevee: 1040, statut: 'solde' });
    expect(await physique()).toBe(5000 - 1040);
    expect(await engage()).toBe(0);
  });

  test('chargement par le numéro du bon (scan)', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    const bon = await BonEnlevement.findByPk((await chargement.reload()).id_bon);
    await jr.charger({ code: stockEau.formaterCode(bon.code), id_user: usine.id });
    expect((await chargement.reload()).statut).toBe('chargee');
  });

  test('pas validé : refusé ; déjà chargé : refusé', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await refuse(jr.charger({ id_chargement: chargement.id, id_user: usine.id }), 'pas encore été validée');
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    await jr.charger({ id_chargement: chargement.id, id_user: usine.id });
    await refuse(jr.charger({ id_chargement: chargement.id, id_user: usine.id }), 'déjà été fait');
    expect(await physique()).toBe(5000 - 1040);
  });

  test('un bon de revendeur ne se retire pas à l\'écran Retrait (ni partiellement)', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    const idBon = (await chargement.reload()).id_bon;
    await refuse(stockEau.enlever({ id_bon: idBon, quantite: 1040, id_user: usine.id }), 'Revendeurs du jour');
    await refuse(stockEau.enlever({ id_bon: idBon, quantite: 500, id_user: usine.id, chargementRevendeur: true }), 'en totalité');
    expect(await physique()).toBe(5000);
  });

  test('pas de retour isolé sur un bon de revendeur : seulement le retour du soir', async () => {
    const chargement = await journeeChargee();
    await refuse(stockEau.retourner({ id_bon: chargement.id_bon, quantite: 10, id_user: usine.id }), 'retour du soir');
  });

  test('avant la bascule : chargement sans mouvement de stock', async () => {
    STOCK.bonsActifs = false;
    const chargement = await journeeChargee();
    expect(chargement.statut).toBe('chargee');
    expect(await physique()).toBe(5000);
  });
});

describe('ventes : reste à vendre et vérification', () => {
  test('reste à vendre = chargé (hors bonus) − ventes reçues', async () => {
    await journeeChargee();
    await venteTelephone(300);
    await venteTelephone(150);
    const e = await jr.etat(revendeur.id);
    expect(e).toMatchObject({ estCharge: true, charge: 1000, bonus: 40, vendu: 450, resteAVendre: 550, ouverte: true });
  });

  test('vente refusée tant que le chargement n\'est pas fait', async () => {
    const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
    await refuse(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 10 }), 'pas encore validé');
    await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gestionnaire.id });
    await refuse(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 10 }), 'pas encore validé');
  });

  test('vente acceptée dans la limite, refusée au-delà du reste à vendre (le bonus ne compte pas)', async () => {
    await journeeChargee();
    await venteTelephone(950);
    await expect(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 50 })).resolves.toBeTruthy();
    await refuse(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 51 }), 'ne reste que 50');
  });

  test('journée clôturée : vente refusée', async () => {
    await journeeChargee();
    await cloturer();
    await refuse(jr.verifierVente({ id_revendeur: revendeur.id, date: aujourdhui(), quantite: 1 }), 'clôturée');
  });
});

describe('retour du soir', () => {
  test('refusé tant que la journée n\'est pas clôturée', async () => {
    await journeeChargee();
    const journee = await JourneeRevendeur.findOne();
    await refuse(jr.enregistrerRetour({ id_journee: journee.id, ramene: 500, bonus_ramene: 20, bonus_correct: true, id_user: usine.id }), 'pas encore clôturé');
  });

  test('tout est juste : pas de dette, sachets remis en stock, bon clôturé, journée « controlee »', async () => {
    const chargement = await journeeChargee();
    await venteTelephone(500);
    const journee = await cloturer();
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 500, bonus_ramene: 20, bonus_correct: true, id_user: usine.id });
    expect(retour).toMatchObject({ charge: 1000, bonus_charge: 40, vendu: 500, ramene: 500, bonus_ramene: 20, manque_sachets: 0, manque_bonus: 0, dette: 0, surplus: 0, anomalie: false });
    // 5000 − 1040 + 520
    expect(await physique()).toBe(4480);
    const bon = await BonEnlevement.findByPk(chargement.id_bon);
    expect(bon.statut).toBe('cloture');
    expect(await engage()).toBe(0);
    expect((await journee.reload()).statut).toBe('controlee');
  });

  test('manque de sachets : dette', async () => {
    await journeeChargee();
    await venteTelephone(400);
    const journee = await cloturer();
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 500, bonus_ramene: 24, bonus_correct: true, id_user: usine.id });
    expect(retour).toMatchObject({ manque_sachets: 100, dette: 100, anomalie: false });
  });

  test('manque sur le bonus saisi à la main : ajouté à la dette', async () => {
    await journeeChargee();
    await venteTelephone(500);
    const journee = await cloturer();
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 500, bonus_ramene: 10, bonus_correct: false, manque_bonus: 10, id_user: usine.id });
    expect(retour).toMatchObject({ manque_sachets: 0, manque_bonus: 10, dette: 10 });
  });

  test('bonus ni « correct » ni manque saisi : refusé', async () => {
    await journeeChargee();
    const journee = await cloturer();
    await refuse(jr.enregistrerRetour({ id_journee: journee.id, ramene: 1000, bonus_ramene: 40, bonus_correct: false, id_user: usine.id }), 'Bonus correct');
  });

  test('surplus : anomalie, pas de crédit', async () => {
    await journeeChargee();
    await venteTelephone(500);
    const journee = await cloturer();
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 530, bonus_ramene: 20, bonus_correct: true, id_user: usine.id });
    expect(retour).toMatchObject({ manque_sachets: 0, surplus: 30, dette: 0, anomalie: true });
  });

  test('retour enregistré deux fois : refusé', async () => {
    await journeeChargee();
    const journee = await cloturer();
    await jr.enregistrerRetour({ id_journee: journee.id, ramene: 1000, bonus_ramene: 40, bonus_correct: true, id_user: usine.id });
    await refuse(jr.enregistrerRetour({ id_journee: journee.id, ramene: 1000, bonus_ramene: 40, bonus_correct: true, id_user: usine.id }), 'déjà été enregistré');
    expect(await RetourRevendeur.count()).toBe(1);
  });

  test('bon clôturé : plus aucun retrait ni retour', async () => {
    const chargement = await journeeChargee();
    const journee = await cloturer();
    await jr.enregistrerRetour({ id_journee: journee.id, ramene: 1000, bonus_ramene: 40, bonus_correct: true, id_user: usine.id });
    await refuse(stockEau.retourner({ id_bon: chargement.id_bon, quantite: 1, id_user: usine.id }), 'clôturé');
  });

  test('avant la bascule : retour et dette sans mouvement de stock', async () => {
    STOCK.bonsActifs = false;
    await journeeChargee();
    await venteTelephone(400);
    const journee = await cloturer();
    const retour = await jr.enregistrerRetour({ id_journee: journee.id, ramene: 500, bonus_ramene: 24, bonus_correct: true, id_user: usine.id });
    expect(retour.dette).toBe(100);
    expect(await physique()).toBe(5000);
  });
});
