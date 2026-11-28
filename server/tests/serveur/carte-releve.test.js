// Étape 4, fonctionnalité 9 : relevé de la carte client (lignes, entrées / sorties, solde après, totaux, périodes,
// toutes les cartes du client) ; annulation d'un chargement (admin, motif ; vente annulée, paiement retiré ; refus si
// déjà utilisé en partie, carte remplacée ou déjà annulé) ; carte perdue (bons de l'ancienne carte valables, ancienne
// refusée, nouvelle carte avec le solde) ; accès (caissier, gestionnaire, admin ; lien sur la page Clients).
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui, periodePrecedente } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const stockEau = require('../../services/stockEau');

const { sequelize, Vente, Paiement, BonEnlevement, CarteMouvement, StockSachetEntree } = db;

let admin;
let caissier;
let client;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1
  client = await creerClient({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  carte = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.user.id }))[0].carte;
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

// Dotation et retrait créent des bons : ils exigent les bons d'enlèvement activés (Étape 4 F10)
const STOCK = require('../../config/stock');
const bonsActifsAvant = STOCK.bonsActifs;
beforeAll(() => { STOCK.bonsActifs = true; });
afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const charger = (quantite, prix = 50, numero = carte.numero) =>
  caissier.agent.post('/caisse-cartes/charger').type('form').send({ numero, quantite, prix_unitaire: prix });
const retirer = (quantite, numero = carte.numero) =>
  caissier.agent.post('/caisse-cartes/retirer').type('form').send({ numero, quantite });
const releve = (agent, query = '') => agent.get(`/caisse-cartes/releve/${client.id}${query}`);
const chargements = () => CarteMouvement.findAll({ where: { type: 'chargement' }, order: [['id', 'ASC']] });
const annuler = (agent, id, motif = 'erreur de saisie') => agent.post(`/caisse-cartes/chargement/${id}/annuler`).type('form').send({ motif });
const texte = async (agent, res) => (await pageApres(agent, res)).text;

describe('relevé', () => {
  test('lignes, solde après chaque opération, totaux (chargé, payé, retiré), bon du retrait ; lien depuis la fiche', async () => {
    await charger(200, 50);
    await retirer(30);
    await charger(100, 45);
    const bon = await BonEnlevement.findOne();
    const html = (await releve(caissier.agent)).text;
    expect(html).toContain('id="lignesReleve"');
    expect(html).toContain('data-solde-debut="0"');
    expect(html).toContain('data-charge="300"');
    expect(html).toContain('data-retire="30"');
    expect(html).toContain('data-solde-fin="270"');
    expect(html).toMatch(/14\D500 F payés/); // 10 000 + 4 500
    expect(html).toMatch(/10\D000 F payés/);
    expect(html).toContain(`bon n° ${stockEau.formaterCode(bon.code)}`);
    expect(html.match(/<tr data-ligne=/g)).toHaveLength(3);
    expect((await caissier.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text).toContain(`href="/caisse-cartes/releve/${client.id}"`);
  });

  test('période : solde au début reprend ce qui précède ; période libre ; dates invalides → tout', async () => {
    await charger(200);
    const [premier] = await chargements();
    const moisDernier = periodePrecedente('mensuel');
    await CarteMouvement.update({ date_operation: new Date(`${moisDernier.debut.slice(0, 8)}15T12:00:00Z`) }, { where: { id: premier.id } });
    await retirer(50);

    let html = (await releve(caissier.agent, '?periode=mois')).text;
    expect(html).toContain('data-solde-debut="200"');
    expect(html).toContain('data-charge="0"');
    expect(html).toContain('data-retire="50"');
    expect(html).toContain('data-solde-fin="150"');
    html = (await releve(caissier.agent, '?periode=mois_dernier')).text;
    expect(html).toContain('data-solde-debut="0"');
    expect(html).toContain('data-solde-fin="200"');
    html = (await releve(caissier.agent, '?periode=libre&du=2026-11-20&au=2026-11-01')).text;
    expect(html).toContain('data-erreur="1"');
    expect(html).toContain('data-solde-fin="150"');
  });

  test('accès : caissier et gestionnaire voient (sans bouton d’annulation) ; magasinier refusé ; lien page Clients', async () => {
    await charger(10);
    const [c] = await chargements();
    expect((await releve(caissier.agent)).text).not.toContain(`data-annuler-chargement="${c.id}"`);
    expect((await releve(admin.agent)).text).toContain(`data-annuler-chargement="${c.id}"`);
    const gestionnaire = await connecterWeb('gestionnaire');
    expect((await releve(gestionnaire.agent)).status).toBe(200);
    expect((await gestionnaire.agent.get('/personnes/index')).text).toContain(`data-releve="${client.id}"`);
    const magasinier = await connecterWeb('magasinier');
    expect((await releve(magasinier.agent)).headers.location).toBe('/dashboard/index');
    expect((await caissier.agent.get('/caisse-cartes/releve/99999')).headers.location).toBe('/caisse-cartes/lire');
  });
});

describe('annuler un chargement', () => {
  test('admin, motif : sachets retirés, vente annulée (ventes annulées), paiement retiré ; montant à rendre ; pas deux fois', async () => {
    await charger(200, 50);
    await charger(100, 45);
    const [, second] = await chargements();
    const venteId = second.id_vente;

    expect(await texte(admin.agent, await annuler(admin.agent, second.id, ''))).toContain('motif');
    const page = await texte(admin.agent, await annuler(admin.agent, second.id));
    expect(page).toContain('Chargement annulé');
    expect(page).toContain('Rendez 4');
    expect((await carte.reload()).solde_sachets).toBe(200);
    expect(await Vente.findByPk(venteId)).toBeNull();
    expect(await Paiement.count({ where: { id_vente: venteId } })).toBe(0);
    const [[annulee]] = await sequelize.query('SELECT type_vente, montant, observation FROM ventes_annuler WHERE id = ?', { replacements: [venteId] });
    expect(annulee).toMatchObject({ type_vente: 'carte', montant: 4500 });
    expect(annulee.observation).toContain('erreur de saisie');

    const html = (await releve(admin.agent)).text;
    expect(html).toContain('data-annulee="1"');
    expect(html).toContain('Annulation du chargement');
    expect(html).toContain('data-charge="200"');
    expect(html).toContain('data-solde-fin="200"');
    expect(html).not.toContain(`data-annuler-chargement="${second.id}"`);
    // Fiche de la carte : badge « annulé », plus de bouton Annuler sur ce chargement
    const fiche = (await admin.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text;
    expect(fiche).toContain(`data-chargement-annule="${second.id}"`);
    expect(fiche).not.toContain(`data-annuler-chargement="${second.id}"`);
    expect(await texte(admin.agent, await annuler(admin.agent, second.id))).toContain('déjà annulée');
    expect((await comptes.verifierSoldes()).length).toBe(0);
  });

  test('déjà utilisé en partie : refusé ; après annulation du bon de retrait (rien remis) : accepté', async () => {
    await charger(200);
    await retirer(50);
    const [c] = await chargements();
    expect(await texte(admin.agent, await annuler(admin.agent, c.id))).toContain('déjà été utilisé en partie');
    expect(await Vente.count()).toBe(1);
    const bon = await BonEnlevement.findOne();
    expect(await texte(admin.agent, await admin.agent.post(`/caisse-cartes/bon-client/${bon.id}/annuler`).type('form').send({ motif: 'erreur' }))).toContain('reviennent sur la carte');
    expect(await texte(admin.agent, await annuler(admin.agent, c.id))).toContain('Chargement annulé');
    expect((await carte.reload()).solde_sachets).toBe(0);
    expect(await Vente.count()).toBe(0);
  });

  test('caissier et gestionnaire refusés ; depuis la fiche, le bouton n’apparaît que pour l’admin', async () => {
    await charger(10);
    const [c] = await chargements();
    const gestionnaire = await connecterWeb('gestionnaire');
    for (const u of [caissier, gestionnaire]) {
      expect((await annuler(u.agent, c.id)).headers.location).toBe('/dashboard/index');
      expect((await u.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text).not.toContain(`data-annuler-chargement="${c.id}"`);
    }
    expect((await admin.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text).toContain(`data-annuler-chargement="${c.id}"`);
    const res = await annuler(admin.agent, c.id);
    expect(res.headers.location).toBe(`/caisse-cartes/lire?numero=${carte.numero}`);
    expect(await Vente.count()).toBe(0);
  });
});

describe('carte perdue', () => {
  test('bon de l’ancienne carte valable à l’usine ; ancienne refusée ; nouvelle carte avec le solde ; relevé des deux cartes', async () => {
    await charger(100);
    await retirer(20);
    const ancienBon = await BonEnlevement.findOne();
    const [chargementAncien] = await chargements();
    const { nouvelle } = await cartes.remplacerCarte({ type: 'client', id: client.id, motif: 'perdue', idUser: admin.user.id });
    expect(nouvelle.solde_sachets).toBe(80);

    // L'usine remet le bon imprimé avec l'ancienne carte
    await stockEau.enlever({ id_bon: ancienBon.id, quantite: 20, id_user: admin.user.id, source: 'mobile' });
    expect((await ancienBon.reload()).statut).toBe('solde');
    // L'ancienne carte est refusée, la nouvelle retire
    expect(await texte(caissier.agent, await retirer(5))).toContain('remplacée');
    await retirer(30, nouvelle.numero);
    expect((await nouvelle.reload()).solde_sachets).toBe(50);
    // Le chargement de l'ancienne carte ne s'annule plus
    expect(await texte(admin.agent, await annuler(admin.agent, chargementAncien.id))).toContain('remplacée');

    const html = (await releve(caissier.agent)).text;
    expect(html).toContain('(remplacée)');
    expect(html).toContain('data-type="transfert_sortant"');
    expect(html).toContain('data-type="transfert_entrant"');
    expect(html).toContain('data-solde-fin="50"');
    expect(html).toContain('data-retire="50"');
    expect((await comptes.verifierSoldes()).length).toBe(0);
  });
});
