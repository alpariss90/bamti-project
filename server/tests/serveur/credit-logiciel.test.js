// Mention « Logiciel développé par Al-Itqan Information System — Tél. 80 72 87 69 » en bas de tout imprimé remis
// au client (décision du 2026-12-17 ; texte unique : config/constantes.js, CREDIT_LOGICIEL).
const fs = require('fs');
const path = require('path');
const PizZip = require('pizzip');
const { viderBase, connecterWeb, creerClient, fermer, db } = require('../helpers/base');
const { CREDIT_LOGICIEL } = require('../../config/constantes');
const STOCK = require('../../config/stock');

const RACINE = path.join(__dirname, '..', '..');
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8');
// Le texte tel que l'écrit EJS (<%= %> : apostrophes et tirets inchangés, é inchangé)
const TEXTE = 'Logiciel développé par Al-Itqan Information System — Tél. 80 72 87 69';

let admin;
let caissier;
let client;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await creerClient({ nom: 'Anonyme' });
  client = await creerClient();
});

afterEach(() => { STOCK.bonsActifs = false; });

afterAll(fermer);

test('un seul texte, avec le bon nom et le bon numéro', () => {
  expect(CREDIT_LOGICIEL).toBe(TEXTE);
});

test('reçu de vente : le texte vient de la page (plus l\'ancien « ITQUAN »)', async () => {
  const js = lire('public/js/recu-vente.js');
  expect(js).not.toMatch(/ITQUAN/i);
  expect(js).toContain('window.CREDIT_LOGICIEL');
  for (const [qui, url] of [[admin, '/ventes/index'], [caissier, '/ventes/index/caissier']]) {
    const page = await qui.agent.get(url);
    expect(page.status).toBe(200);
    expect(page.text).toContain(`window.CREDIT_LOGICIEL = ${JSON.stringify(TEXTE)};`);
    // Facture « Liste complète des ventes » : mention en pied de chaque page
    expect(page.text).toContain(`@bottom-center { content: ${JSON.stringify(TEXTE)};`);
  }
});

test('relevé des versements d\'un client : en pied de chaque page', async () => {
  const page = await admin.agent.get(`/ventes/versements/${client.id}`);
  expect(page.status).toBe(200);
  expect(page.text).toContain(`@bottom-center { content: ${JSON.stringify(TEXTE)};`);
});

test.each(['/reservations/index', '/reservations/non-livrees'])('bon de réservation (%s)', async (url) => {
  const page = await admin.agent.get(url);
  expect(page.status).toBe(200);
  expect(page.text).toContain(`class="credit-logiciel"`);
  expect(page.text).toContain(TEXTE);
});

test('bon de ticket (A5)', async () => {
  STOCK.bonsActifs = true;
  await admin.agent.post('/tickets/createOrUpdate').type('form')
    .send({ id_client: client.id, quantite: 20, bonus: '', nom_chauffeur: 'Moussa', marque_voiture: 'Toyota' });
  const ticket = await db.Ticket.findOne();
  const page = await admin.agent.get(`/tickets/${ticket.id}/bon`);
  expect(page.status).toBe(200);
  expect(page.text).toContain(TEXTE);
});

test('cartes : bons et reçu de chargement, relevé', () => {
  for (const f of ['views/cartes/bon_client.ejs', 'views/cartes/bon_famille.ejs', 'views/cartes/recu_chargement.ejs']) {
    expect(lire(f)).toContain('<%= creditLogiciel %>');
  }
  expect(lire('views/cartes/releve.ejs')).toContain("include('../partials/credit_logiciel_pages')");
});

test('facture proforma : le modèle Word porte {credit_logiciel}, rempli par le contrôleur', () => {
  const zip = new PizZip(fs.readFileSync(path.join(RACINE, 'public/modeldoc/facture_proforma.docx')));
  expect(zip.file('word/document.xml').asText()).toContain('{credit_logiciel}');
  expect(lire('controllers/factureController.js')).toContain('credit_logiciel: CREDIT_LOGICIEL');
});
