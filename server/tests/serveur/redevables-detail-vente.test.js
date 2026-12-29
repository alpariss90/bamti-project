// Redevables (décisions du 2026-12-29) : « Détails » montre seulement la vente cliquée et ses versements (redevables,
// liste des ventes, caissier) ; versements seulement depuis la liste des redevables (plus dans la liste des ventes) ;
// après un versement on reste sur la liste des redevables (ou sur le détail de la vente) ; montant avec espaces.
// controllers/venteController.js (ajouterVersement, versementsVente), views/ventes/versements_vente.ejs,
// views/partials/modal_versement.ejs, views/ventes/redevable.ejs, index.ejs, caissier.ejs.
const { viderBase, connecterWeb, creerClient, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');

const { Vente, Paiement } = db;

let admin;
let caissier;
let client;

const texte = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// Trois ventes à crédit du même client : 200 × 250 = 50 000 (versé 5 000), 100 × 200 = 20 000, 40 × 250 = 10 000
async function troisDettes() {
  const creer = (quantite, prix) => Vente.create({ type_vente: 'usine', quantite, prix_unitaire: prix, montant: quantite * prix,
    type_paiement: 'echellonner', date_vente: aujourdhui(), id_client: client.id, user: admin.user.id });
  const v1 = await creer(200, 250);
  const v2 = await creer(100, 200);
  const v3 = await creer(40, 250);
  await Paiement.create({ id_vente: v1.id, montant: 5000, date: aujourdhui(), id_user: admin.user.id, observation: 'avance v1' });
  await Paiement.create({ id_vente: v2.id, montant: 3000, date: aujourdhui(), id_user: admin.user.id, observation: 'avance v2' });
  return [v1, v2, v3];
}

const verser = (champs) => admin.agent.post('/ventes/AjouterVersement').type('form').send({ date: aujourdhui(), ...champs });

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin', { nom: 'Patron Admin' });
  caissier = await connecterWeb('caissier');
  client = await creerClient({ nom: 'Boutique', prenom: 'Awa' });
});

afterAll(fermer);

describe('« Détails » : seulement la vente cliquée', () => {
  test('la page montre cette vente et ses versements, pas ceux des autres ventes du client', async () => {
    const [v1] = await troisDettes();
    const page = texte((await admin.agent.get(`/ventes/versements/vente/${v1.id}?retour=redevable`)).text);
    expect(page).toContain(`Vente n° ${v1.id}`);
    expect(page).toContain('50 000 F'); // total
    expect(page).toContain('45 000 F'); // reste
    expect(page).toContain('avance v1');
    expect(page).not.toContain('avance v2');
    expect(page).toContain('Versements de cette vente (1)');
    expect(page).toContain('Non soldée');
    // Rappel des autres dettes, sans les détailler : 45 000 + 17 000 + 10 000
    expect(page).toContain('Ce client doit au total 72 000 F sur 3 ventes non soldées (dont 27 000 F sur ses autres ventes)');
    expect(page).toContain('Faire un versement');
    expect(page).toContain('Retour aux redevables');
  });

  test('les trois boutons « Détails » mènent au détail de la vente (redevables, ventes, caissier)', async () => {
    const [v1] = await troisDettes();
    const redevables = (await admin.agent.get('/ventes/redevable')).text;
    expect(redevables).toContain(`/ventes/versements/vente/${v1.id}?retour=redevable`);
    expect(redevables).not.toContain(`/ventes/versements/${client.id}"`);
    const ventes = (await admin.agent.get('/ventes/index')).text;
    expect(ventes).toContain(`/ventes/versements/vente/${v1.id}?retour=ventes`);

    await Vente.update({ user: caissier.user.id }, { where: { id: v1.id } });
    const pageCaissier = (await caissier.agent.get('/ventes/index/caissier')).text;
    expect(pageCaissier).toContain(`/ventes/versements/vente/${v1.id}?retour=caissier`);
  });

  test('depuis la liste des ventes ou le caissier : pas de bouton de versement, retour à la bonne page', async () => {
    const [v1] = await troisDettes();
    const depuisVentes = texte((await admin.agent.get(`/ventes/versements/vente/${v1.id}?retour=ventes`)).text);
    expect(depuisVentes).toContain('Retour aux ventes');
    expect(depuisVentes).not.toContain('Faire un versement');
    const caisse = await caissier.agent.get(`/ventes/versements/vente/${v1.id}?retour=redevable`);
    expect(texte(caisse.text)).not.toContain('Faire un versement'); // le caissier n'a pas le menu Redevables
  });
});

describe('versements : seulement depuis les redevables', () => {
  test('la liste des ventes n\'a plus « Faire un versement » ; la liste des redevables l\'a, avec la fenêtre partagée', async () => {
    await troisDettes();
    const ventes = (await admin.agent.get('/ventes/index')).text;
    expect(ventes).not.toContain('Faire un versement');
    expect(ventes).not.toContain('id="versementModal"');
    const redevables = (await admin.agent.get('/ventes/redevable')).text;
    expect(redevables).toContain('Faire un versement');
    expect(redevables).toContain('id="montant_affiche"');
    expect(redevables).toContain('name="retour" value="redevable"');
  });

  test('après un versement depuis la liste des redevables, on y reste (message avec le reste)', async () => {
    const [v1] = await troisDettes();
    const res = await verser({ id_vente: v1.id, montant: '10 000', retour: 'redevable', observation: 'tranche 2' });
    expect(res.headers.location).toBe('/ventes/redevable');
    expect((await pageApres(admin.agent, res)).text).toContain('Versement de 10 000 F enregistré pour Boutique Awa. Reste : 35 000 F.');
    expect(await Paiement.sum('montant', { where: { id_vente: v1.id } })).toBe(15000);
  });

  test('montant tapé avec des espaces (« 50 000 ») accepté ; vente soldée annoncée et retirée de la liste', async () => {
    const [, , v3] = await troisDettes();
    const res = await verser({ id_vente: v3.id, montant: '10\u00a0000', retour: 'redevable' });
    expect((await pageApres(admin.agent, res)).text).toContain('La vente est soldée.');
    const redevables = (await admin.agent.get('/ventes/redevable')).text;
    expect(redevables).not.toContain(`/ventes/versements/vente/${v3.id}?`);
  });

  test('refus (montant trop grand, montant vide) : on reste aussi sur la liste des redevables', async () => {
    const [v1] = await troisDettes();
    const trop = await verser({ id_vente: v1.id, montant: '45001', retour: 'redevable' });
    expect(trop.headers.location).toBe('/ventes/redevable');
    expect((await pageApres(admin.agent, trop)).text).toContain('Le montant dépasse le reste à payer (45 000 F).');
    const vide = await verser({ id_vente: v1.id, montant: '', retour: 'redevable' });
    expect(vide.headers.location).toBe('/ventes/redevable');
    expect(await Paiement.count({ where: { id_vente: v1.id } })).toBe(1);
  });

  test('versement depuis le détail d\'une vente : retour sur ce détail', async () => {
    const [, v2] = await troisDettes();
    const res = await verser({ id_vente: v2.id, montant: '7000', retour: 'detail' });
    expect(res.headers.location).toBe(`/ventes/versements/vente/${v2.id}?retour=redevable`);
    const page = texte((await pageApres(admin.agent, res)).text);
    expect(page).toContain('Versements de cette vente (2)');
    expect(page).toContain('10 000 F'); // reste 20 000 − 3 000 − 7 000
  });
});
