// Étape 4, fonctionnalité 5 : exception de l'admin — quantité en plus (aujourd'hui, semaine, mois en cours), motif
// obligatoire ; depuis la page Membres et depuis la fiche de la carte à la caisse ; admin seul ; annulation (motif),
// même si l'exception a déjà servi ; historique affiché.
const { viderBase, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');

const { MembreFamille, CarteMouvement, StockSachetEntree } = db;

let admin;
let caissier;
let membre;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  caissier = await connecterWeb('caissier');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true, plafond_jour: 10, plafond_mois: 100 });
  carte = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.user.id }))[0].carte;
});

// Dotation et retrait créent des bons : ils exigent les bons d'enlèvement activés (Étape 4 F10)
const STOCK = require('../../config/stock');
const bonsActifsAvant = STOCK.bonsActifs;
beforeAll(() => { STOCK.bonsActifs = true; });
afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const texte = async (agent, res) => (await pageApres(agent, res)).text;
const doter = (agent, quantite) => agent.post('/caisse-cartes/doter').type('form').send({ numero: carte.numero, quantite });
const fiche = agent => agent.get(`/caisse-cartes/lire?numero=${carte.numero}`);

describe('page Membres', () => {
  test('l’admin accorde une exception : le membre bloqué est débloqué ; motif obligatoire', async () => {
    await doter(caissier.agent, 10);
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(0);

    let page = await texte(admin.agent, await admin.agent.post(`/membres/exception/${membre.id}`).type('form').send({ quantite: 5, motif: '' }));
    expect(page).toContain('motif');
    expect(await CarteMouvement.count({ where: { type: 'exception' } })).toBe(0);

    page = await texte(admin.agent, await admin.agent.post(`/membres/exception/${membre.id}`).type('form').send({ quantite: 5, motif: 'invités' }));
    expect(page).toContain('Exception de 5 sachet(s) accordée à Issa Awa');
    expect(await CarteMouvement.findOne({ where: { type: 'exception' } })).toMatchObject({ quantite: 5, motif: 'invités', id_user: admin.user.id });
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(5);
    expect(page).toContain('data-action="exception"');
    expect(page).toContain('invités');
    expect(page).toContain('(+5 exc.)');
  });

  test('annuler (motif), même après usage : la quantité est retirée, l’historique le montre', async () => {
    await admin.agent.post(`/membres/exception/${membre.id}`).type('form').send({ quantite: 5, motif: 'invités' });
    await doter(caissier.agent, 15);
    const exc = await CarteMouvement.findOne({ where: { type: 'exception' } });

    let page = await texte(admin.agent, await admin.agent.post(`/membres/exception/annuler/${exc.id}`).type('form').send({ motif: '' }));
    expect(page).toContain('motif');
    page = await texte(admin.agent, await admin.agent.post(`/membres/exception/annuler/${exc.id}`).type('form').send({ motif: 'erreur de saisie' }));
    expect(page).toContain('Exception annulée.');
    const d = await comptes.disponibleFamille(membre.id);
    expect(d.periodes.jour.exceptions).toBe(0);
    expect(d.autorise).toBe(0);
    expect(page).toContain('erreur de saisie');
    // Déjà annulée
    page = await texte(admin.agent, await admin.agent.post(`/membres/exception/annuler/${exc.id}`).type('form').send({ motif: 'encore' }));
    expect(page).toContain('déjà annulée');
  });

  test('le gestionnaire et le caissier ne peuvent pas', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    for (const u of [gestionnaire, caissier]) {
      const res = await u.agent.post(`/membres/exception/${membre.id}`).type('form').send({ quantite: 5, motif: 'x' });
      expect(res.headers.location).toBe('/dashboard/index');
    }
    expect(await CarteMouvement.count({ where: { type: 'exception' } })).toBe(0);
  });
});

describe('fiche de la carte à la caisse', () => {
  test('l’admin voit le formulaire (mis en avant si bloqué) et accorde : le membre peut être servi', async () => {
    await doter(caissier.agent, 10);
    let html = (await fiche(admin.agent)).text;
    expect(html).toContain('id="formException"');
    expect(html).toContain('data-plafond-max="100"');
    expect(html).toContain('le membre est bloqué');

    const page = await texte(admin.agent, await admin.agent.post('/caisse-cartes/exception').type('form').send({ numero: carte.numero, quantite: 3, motif: 'cérémonie' }));
    expect(page).toContain('le membre peut être servi');
    expect(page).toContain('data-autorise="3"');
    expect(page).toContain('id="exceptionsMembre"');
    expect(page).toContain('cérémonie');

    html = (await fiche(caissier.agent)).text;
    expect(html).not.toContain('id="formException"');
    expect(html).toContain('id="exceptionsMembre"');
    expect(html).not.toContain('data-annuler-exception');
  });

  test('annuler depuis la fiche ; caissier et gestionnaire refusés', async () => {
    await admin.agent.post('/caisse-cartes/exception').type('form').send({ numero: carte.numero, quantite: 3, motif: 'cérémonie' });
    const exc = await CarteMouvement.findOne({ where: { type: 'exception' } });
    const gestionnaire = await connecterWeb('gestionnaire');
    for (const u of [gestionnaire, caissier]) {
      expect((await u.agent.post('/caisse-cartes/exception').type('form').send({ numero: carte.numero, quantite: 3, motif: 'x' })).headers.location).toBe('/dashboard/index');
      expect((await u.agent.post(`/caisse-cartes/exception/${exc.id}/annuler`).type('form').send({ motif: 'x' })).headers.location).toBe('/dashboard/index');
    }
    expect((await fiche(admin.agent)).text).toContain(`data-annuler-exception="${exc.id}"`);
    const res = await admin.agent.post(`/caisse-cartes/exception/${exc.id}/annuler`).type('form').send({ motif: 'pas venu' });
    expect(res.headers.location).toBe(`/caisse-cartes/lire?numero=${carte.numero}`);
    const page = await texte(admin.agent, res);
    expect(page).toContain('Exception annulée.');
    expect(page).toContain('data-annulee="1"');
    expect(await CarteMouvement.count({ where: { type: 'exception' } })).toBe(1);
    expect((await comptes.disponibleFamille(membre.id)).periodes.jour.exceptions).toBe(0);
  });

  test('sans plafond : pas de formulaire d’exception (la carte reste refusée)', async () => {
    await membre.update({ plafond_jour: null, plafond_mois: null });
    expect((await fiche(admin.agent)).text).not.toContain('id="formException"');
  });
});
