// Rapport journalier d'un utilisateur, fonctionnalité 4 (2026-12-28) : rapport du revendeur = sa journée
// (chargements, ventes et argent reçus du téléphone, commandes, envois refusés, clôture, retour du soir, caisse)
// — services/rapportUtilisateur.js (blocRevendeur), vue rapport_utilisateur/rapport.ejs.
const crypto = require('crypto');
const { viderBase, connecterWeb, creerClient, creerUtilisateur, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const jr = require('../../services/journeeRevendeur');
const STOCK = require('../../config/stock');
const rapportUtilisateur = require('../../services/rapportUtilisateur');

const { Revendeur, JourneeRevendeur, VenteTmp, PaiementTmp, ClientTmp, StockSachetEntree, Commande, CommandePrise, EnvoiRefuse } = db;

const jour = aujourdhui();
const HIER = ajouterJours(jour, -1);

let admin;
let gest;
let usine;
let revendeur;
let clientTel;
let commande;

const page = () => admin.agent.get(`/rapport-utilisateur/voir?date=${jour}&user=${revendeur.id}`);
const rapport = () => rapportUtilisateur.rapport({ idUser: revendeur.id, jour });

// Chargement de 1 000 + 40 offerts, validé par le gestionnaire, chargé par l'usine
async function charger() {
  const { chargement } = await jr.demander({ id_revendeur: revendeur.id, quantite: 1000 });
  await jr.valider({ id_chargement: chargement.id, quantite: 1000, bonus: 40, id_user: gest.user.id });
  await jr.charger({ id_chargement: chargement.id, id_user: usine.user.id });
}

// 400 sachets à crédit (100 000 payés) + 100 sachets d'une commande, payés comptant
async function vendre() {
  const v1 = await VenteTmp.create({ type_vente: 'livrer', quantite: 400, type_paiement: 'echellonner', montant: 140000, prix_unitaire: 350,
    date_vente: jour, id_client: clientTel.id, user: revendeur.id });
  await PaiementTmp.create({ id_vente: v1.id, montant: 100000, date: jour });
  const v2 = await VenteTmp.create({ type_vente: 'livrer', quantite: 100, type_paiement: 'total', montant: 35000, prix_unitaire: 350,
    date_vente: jour, id_client: clientTel.id, user: revendeur.id, id_commande: commande.id });
  await PaiementTmp.create({ id_vente: v2.id, montant: 35000, date: jour });
}

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  admin = await connecterWeb('admin');
  gest = await connecterWeb('gestionnaire', { nom: 'Gérant Moussa' });
  usine = await connecterWeb('usine', { nom: 'Magasin Usine' });
  revendeur = await creerUtilisateur('revendeur', { nom: 'Ali Moussa' });
  await Revendeur.create({ nom: 'Moussa', prenom: 'Ali', id_user: revendeur.id, gain_par_sachet: 5 });
  await creerClient({ nom: 'Anonyme', prenom: '' });
  const client = await creerClient({ nom: 'Boutique', prenom: 'Awa' });
  clientTel = await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
  await StockSachetEntree.create({ quantite: 5000, date_production: jour, observation: 'production test' });
  commande = await Commande.create({ id_client: client.id, quantite: 100, prix_unitaire: 350, date_commande: jour, statut: 'en attente' });
  await CommandePrise.create({ id_commande: commande.id, id_revendeur: revendeur.id, action: 'prise', quantite: 100, id_user: revendeur.id, date_action: new Date() });
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

describe('rapport journalier du revendeur', () => {
  test('le revendeur est dans la liste des personnes', async () => {
    const html = (await admin.agent.get('/rapport-utilisateur/index')).text;
    expect(html).toContain('Ali Moussa (Revendeur)');
    expect(html).toContain('caissier, gestionnaire, revendeur');
  });

  test('journée en cours : chargement, ventes et argent du téléphone pas encore validés, ancienne dette encaissée', async () => {
    await charger();
    await vendre();
    // Vente d'hier, payée en partie aujourd'hui (ancienne dette)
    const vHier = await VenteTmp.create({ type_vente: 'livrer', quantite: 50, type_paiement: 'echellonner', montant: 17500, prix_unitaire: 350,
      date_vente: HIER, id_client: clientTel.id, user: revendeur.id });
    await PaiementTmp.create({ id_vente: vHier.id, montant: 5000, date: jour });
    await EnvoiRefuse.create({ uuid: crypto.randomUUID(), id_revendeur: revendeur.id, type: 'vente', contenu: '{}',
      motif: 'Il ne reste que 10 sachets', statut: 'en_attente', premier_envoi: new Date(), dernier_envoi: new Date() });

    const r = await rapport();
    expect(r.revendeur.journee.statutBrut).toBe('ouverte');
    expect(r.revendeur.totauxJournee).toEqual({ charge: 1000, bonus: 40, nbChargements: 1 });
    expect(r.revendeur.chargements[0]).toMatchObject({ demande: 1000, valide: 1000, bonus: 40, validePar: 'Gérant Moussa', chargePar: 'Magasin Usine', etat: 'Chargée' });
    expect(r.revendeur.ventesRev.totaux).toEqual({ nombre: 2, quantite: 500, montant: 175000, payeJour: 135000, reste: 40000, commandes: 1, enAttente: 2 });
    expect(r.revendeur.versementsRev.totaux).toEqual({ nombre: 3, total: 140000, jour: 135000, anciennes: 5000 });
    expect(r.revendeur.commandesRev).toHaveLength(1);
    expect(r.revendeur.commandesRev[0]).toMatchObject({ action: 'Prise en charge', numero: commande.id, client: 'Boutique Awa', quantite: 100 });
    expect(r.revendeur.refus[0]).toMatchObject({ type: 'Vente', decision: 'En attente du gestionnaire' });
    expect(r.revendeur.retour).toBeNull();

    const html = (await page()).text;
    expect(html).toContain('Rapport journalier — Ali Moussa');
    expect(html).toMatch(/data-test="charge">1[\s  ]000</);
    expect(html).toMatch(/data-test="montant-ventes">175[\s  ]000 F</);
    expect(html).toMatch(/data-test="encaisse">140[\s  ]000 F</);
    expect(html).toContain('data-section="chargements"');
    expect(html).toContain('data-section="ventes-revendeur"');
    expect(html).toContain('commande n° ' + commande.id);
    expect(html).toContain('2 vente(s) pas encore validée(s)');
    expect(html).toContain('(ancienne dette)');
    expect(html).toContain('data-section="commandes-revendeur"');
    expect(html).toContain('data-section="refus-revendeur"');
    expect(html).toContain('data-test="pas-de-retour"');
    expect(html).toContain('data-test="non-cloturee"');
    expect(html).toContain('L’argent est encore chez Ali Moussa');
  });

  test('journée clôturée, argent remis au gestionnaire, retour du soir fait', async () => {
    await charger();
    await vendre();
    await jr.cloturer({ id_revendeur: revendeur.id, id_destinataire: gest.user.id, montant: 135000, par: 'revendeur', id_user: revendeur.id });
    const journee = await JourneeRevendeur.findOne({ where: { date_journee: jour } });
    await jr.enregistrerRetour({ id_journee: journee.id, ramene: 490, bonus_ramene: 40, bonus_correct: true, id_user: usine.user.id });

    const r = await rapport();
    expect(r.revendeur.journee.statutBrut).toBe('controlee');
    expect(r.revendeur.journee.secours).toBe(false);
    expect(r.revendeur.ventesRev.totaux.enAttente).toBe(0);
    expect(r.revendeur.retour).toMatchObject({ charge: 1000, vendu: 500, ramene: 490, manqueSachets: 10, par: 'Magasin Usine' });
    expect(r.caisse.cloturee).toBe(true);
    expect(r.caisse.encaisse).toBe(135000);
    expect(r.caisse.remise).toMatchObject({ destinataire: 'Gérant Moussa', remis: 135000, ecart: 0 });

    const html = (await page()).text;
    expect(html).toContain('Retour du soir fait');
    expect(html).toContain('clôturée par le revendeur');
    expect(html).toContain('id="blocRetour"');
    expect(html).toMatch(/data-test="manque">10</);
    expect(html).toMatch(/data-test="remise">135[\s  ]000 F à Gérant Moussa/);
    expect(html).not.toContain('pas encore validée');
  });

  test('clôture de secours par le gestionnaire, sans argent : rien à remettre', async () => {
    await charger();
    await jr.cloturer({ id_revendeur: revendeur.id, par: 'gestionnaire', id_user: gest.user.id, commentaire_cloture: 'Téléphone volé' });

    const r = await rapport();
    expect(r.revendeur.journee).toMatchObject({ secours: true, cloturePar: 'Gérant Moussa', commentaire: 'Téléphone volé' });
    const html = (await page()).text;
    expect(html).toContain('clôture de secours faite par Gérant Moussa');
    expect(html).toContain('Téléphone volé');
    expect(html).toContain('data-test="rien-a-remettre"');
  });

  test('jour sans journée : le rapport s’affiche quand même', async () => {
    const html = (await page()).text;
    expect(html).toContain('data-test="pas-de-journee"');
    expect(html).toContain('Aucun chargement.');
    expect(html).toContain('Aucune vente.');
    expect(html).toContain('Aucun argent encaissé.');
    expect(html).toContain('data-test="non-cloturee"');
    expect(html).not.toContain('L’argent est encore chez');
  });
});
