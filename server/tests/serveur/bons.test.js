// Stock réel : liste des bons non soldés (/bons/index) — contenu, total = stock engagé, par client, filtres,
// ancienneté et couleurs, lien vers l'écran Retrait, droits.
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const STOCK = require('../../config/stock');

const { Reservation } = db;

let gestionnaire;
let anonyme;
let ali;
let awa;

beforeEach(async () => {
  await viderBase();
  anonyme = await creerClient({ nom: 'Anonyme', prenom: 'Anonyme' }); // id 1
  ali = await creerClient({ nom: 'Moussa', prenom: 'Ali', telephone: '96112233' });
  awa = await creerClient({ nom: 'Issa', prenom: 'Awa', telephone: '90445566' });
  gestionnaire = await connecterWeb('gestionnaire');
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

// Bon d'une vente au client, daté d'il y a « jours » jours
function bonVente(client, quantite, jours = 0) {
  return stockEau.creerBon({
    origine_type: 'vente', origine_id: 1, id_client: client.id, beneficiaire: `${client.nom} ${client.prenom}`,
    quantite, date: ajouterJours(aujourdhui(), -jours), id_user: gestionnaire.user.id,
  });
}

const page = (query = {}) => gestionnaire.agent.get('/bons/index').query(query);
const nombre = n => new RegExp(new Intl.NumberFormat('fr-FR').format(n).replace(/[\s  ]/g, '[\\s\\u00a0\\u202f]'));

describe('contenu', () => {
  test('seuls les bons ouverts et partiels apparaissent', async () => {
    const ouvert = await bonVente(ali, 100);
    const partiel = await bonVente(ali, 200);
    const solde = await bonVente(awa, 50);
    const annule = await bonVente(awa, 70);
    await stockEau.enlever({ id_bon: partiel.id, quantite: 50, id_user: gestionnaire.user.id });
    await stockEau.enlever({ id_bon: solde.id, quantite: 50, id_user: gestionnaire.user.id });
    await stockEau.annulerBon(annule.id);

    const res = await page();
    expect(res.status).toBe(200);
    expect(res.text).toContain(stockEau.formaterCode(ouvert.code));
    expect(res.text).toContain(stockEau.formaterCode(partiel.code));
    expect(res.text).not.toContain(stockEau.formaterCode(solde.code));
    expect(res.text).not.toContain(stockEau.formaterCode(annule.code));
  });

  test('le total est égal au stock engagé', async () => {
    const b = await bonVente(ali, 1000);
    await bonVente(awa, 250);
    await stockEau.enlever({ id_bon: b.id, quantite: 400, id_user: gestionnaire.user.id });
    const { engage } = await stockEau.calculerStocks();
    expect(engage).toBe(850);
    const res = await page();
    expect(res.text).toMatch(new RegExp(`id="totalReste">${nombre(850).source}<`));
    expect(res.text).toMatch(new RegExp(`id="totalEngage">${nombre(850).source} sachets`));
  });

  test('téléphone du client, ou de la réservation pour une réservation', async () => {
    await bonVente(ali, 100);
    const resa = await Reservation.create({ nom_prenom: 'Fati Hama', telephone: '97778899', prix_unitaire: 350, qte: 80, date_livraison: aujourdhui(), user: gestionnaire.user.id });
    await stockEau.creerBon({ origine_type: 'reservation', origine_id: resa.id, id_client: anonyme.id, beneficiaire: 'Fati Hama', quantite: 80, id_user: gestionnaire.user.id });
    const res = await page();
    expect(res.text).toContain('96112233');
    expect(res.text).toContain('97778899');
    expect(res.text).toContain(`Réservation n° ${resa.id}`);
  });

  test('lien vers l\'écran Retrait pour chaque bon : pour l\'usine seulement (le gestionnaire suit sans lien)', async () => {
    const b = await bonVente(ali, 100);
    const usine = await connecterWeb('usine');
    expect((await usine.agent.get('/bons/index')).text).toContain(`/retrait/index?code=${b.code}`);
    expect((await page()).text).not.toContain(`/retrait/index?code=${b.code}`);
  });
});

describe('ancienneté', () => {
  test.each([
    [0, 'normal'], [6, 'normal'], [7, 'orange'], [29, 'orange'], [30, 'rouge'], [54, 'rouge'],
  ])('bon de %i jour(s) : %s', async (jours, niveau) => {
    await bonVente(ali, 100, jours);
    const res = await page();
    expect(res.text).toContain(`anciennete-${niveau}">${jours} jour(s)`);
  });

  test('les plus vieux bons d\'abord', async () => {
    const recent = await bonVente(ali, 100, 1);
    const vieux = await bonVente(awa, 100, 40);
    const html = (await page()).text;
    expect(html.indexOf(stockEau.formaterCode(vieux.code))).toBeLessThan(html.indexOf(stockEau.formaterCode(recent.code)));
  });
});

describe('par client', () => {
  test('un résumé par client : nombre de bons, total, plus vieux bon ; plus gros reste en premier', async () => {
    await bonVente(ali, 100, 2);
    await bonVente(ali, 300, 35);
    await bonVente(awa, 150, 3);
    const html = (await page({ onglet: 'clients' })).text;
    expect(html).toContain('id="tableClients"');
    expect(html.indexOf('Moussa Ali')).toBeLessThan(html.indexOf('Issa Awa'));
    expect(html).toMatch(/Moussa Ali[\s\S]*?>2<[\s\S]*?>400<[\s\S]*?anciennete-rouge">35 jour\(s\)/);
    expect(html).toMatch(/id="totalReste">550</);
  });

  test('client Anonyme : regroupé par nom du bénéficiaire', async () => {
    await stockEau.creerBon({ origine_type: 'reservation', id_client: anonyme.id, beneficiaire: 'Fati Hama', quantite: 80, id_user: gestionnaire.user.id });
    await stockEau.creerBon({ origine_type: 'reservation', id_client: anonyme.id, beneficiaire: 'Sani Bako', quantite: 60, id_user: gestionnaire.user.id });
    const html = (await page({ onglet: 'clients' })).text;
    expect(html).toContain('Fati Hama');
    expect(html).toContain('Sani Bako');
    expect(html).toContain('Par client (2)');
  });
});

describe('filtres', () => {
  test('recherche par nom, par téléphone et par numéro de bon', async () => {
    const bAli = await bonVente(ali, 100);
    const bAwa = await bonVente(awa, 200);
    const codeAli = stockEau.formaterCode(bAli.code);
    const codeAwa = stockEau.formaterCode(bAwa.code);

    let html = (await page({ q: 'moussa' })).text;
    expect(html).toContain(codeAli);
    expect(html).not.toContain(codeAwa);

    html = (await page({ q: '90 44 55 66' })).text;
    expect(html).toContain(codeAwa);
    expect(html).not.toContain(codeAli);

    html = (await page({ q: codeAwa })).text;
    expect(html).toContain(codeAwa);
    expect(html).not.toContain(codeAli);
  });

  test('un nom avec accents n\'est pas pris pour un numéro', async () => {
    await bonVente(ali, 100);
    const html = (await page({ q: 'Hélène' })).text;
    expect(html).toContain('Aucun bon ne correspond');
  });

  test('par origine et par ancienneté ; le total filtré change, le total engagé non', async () => {
    await bonVente(ali, 100, 2);
    await bonVente(awa, 200, 40);
    await stockEau.creerBon({ origine_type: 'reservation', id_client: anonyme.id, beneficiaire: 'Fati Hama', quantite: 80, id_user: gestionnaire.user.id });

    let html = (await page({ origine: 'reservation' })).text;
    expect(html).toMatch(/id="totalReste">80</);
    expect(html).toMatch(/id="totalEngage">380 sachets/);

    html = (await page({ age: '30' })).text;
    expect(html).toMatch(/id="totalReste">200</);
    expect(html).toContain('(filtré)');
  });
});

describe('droits et accès', () => {
  test.each(['admin', 'gestionnaire', 'usine'])('%s ouvre la page', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/bons/index')).status).toBe(200);
  });

  test.each(['caissier', 'visualisation', 'magasinier'])('%s est refusé', async (profil) => {
    const u = await connecterWeb(profil);
    expect((await u.agent.get('/bons/index')).status).toBe(302);
  });

  test('lien du menu et lien depuis la page Production seulement quand le stock réel est activé', async () => {
    STOCK.bonsActifs = false;
    let html = (await gestionnaire.agent.get('/stock-sachet/index')).text;
    expect(html).not.toContain('href="/bons/index"');
    STOCK.bonsActifs = true;
    html = (await gestionnaire.agent.get('/stock-sachet/index')).text;
    expect(html).toContain('href="/bons/index"');
    expect(html).toContain('id="lienBonsNonSoldes"');
  });
});
