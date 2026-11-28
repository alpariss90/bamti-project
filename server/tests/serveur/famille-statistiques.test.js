// Étape 4, fonctionnalité 6 : statistiques de la famille — tableau par membre (bons, donnés, remis par l'usine, reste à
// remettre, exceptions, plafond du mois, valeur estimée) et total famille ; bons annulés exclus (visibles dans le
// détail) ; membres désactivés seulement s'ils ont quelque chose ; périodes (mois, mois dernier, libre) ; détail d'un
// membre ; admin seul, lien dans le menu.
const { viderBase, connecterWeb, db, fermer } = require('../helpers/base');
const { aujourdhui, periodePrecedente } = require('../../services/rapport/periode');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const operations = require('../../services/carteOperations');
const stockEau = require('../../services/stockEau');
const { PRIX_SACHET_ESTIME } = require('../../config/constantes');
const { construireMenu } = require('../../utils/menu');

const { MembreFamille, CarteMouvement, StockSachetEntree } = db;

let admin;
let awa;
let moussa;
let carteAwa;
let carteMoussa;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
  awa = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true, plafond_jour: 50, plafond_mois: 300 });
  moussa = await MembreFamille.create({ nom: 'Issa', prenom: 'Moussa', actif: true, plafond_jour: 50 });
  [carteAwa, carteMoussa] = (await cartes.cartesAImprimer({ type: 'famille', ids: [awa.id, moussa.id], idUser: admin.user.id })).map(x => x.carte);
});

// Dotation et retrait créent des bons : ils exigent les bons d'enlèvement activés (Étape 4 F10)
const STOCK = require('../../config/stock');
const bonsActifsAvant = STOCK.bonsActifs;
beforeAll(() => { STOCK.bonsActifs = true; });
afterAll(() => { STOCK.bonsActifs = bonsActifsAvant; });
afterAll(fermer);

const page = (url = '/membres/statistiques') => admin.agent.get(url);
const ligne = (html, idMembre) => html.match(new RegExp(`<tr data-membre="${idMembre}">[\\s\\S]*?</tr>`))[0];

describe('tableau de la famille', () => {
  test('donnés, remis, reste à remettre, exceptions, valeur ; bon annulé exclu ; total famille', async () => {
    const { bon } = await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 15, id_user: admin.user.id });
    await stockEau.enlever({ id_bon: bon.id, quantite: 10, id_user: admin.user.id, source: 'mobile' });
    await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 5, id_user: admin.user.id });
    const { bon: annule } = await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 8, id_user: admin.user.id });
    await operations.annulerBonFamille({ id_bon: annule.id, motif: 'erreur', id_user: admin.user.id });
    await comptes.accorderException({ id_membre: awa.id, quantite: 4, motif: 'invités', id_user: admin.user.id });
    const exc = await comptes.accorderException({ id_membre: awa.id, quantite: 9, motif: 'erreur', id_user: admin.user.id });
    await comptes.annulerMouvement({ id_mouvement: exc.id, motif: 'annulée', id_user: admin.user.id });
    await operations.doterAvecBon({ id_carte: carteMoussa.id, quantite: 7, id_user: admin.user.id });

    const html = (await page()).text;
    expect(html).toContain('id="statsFamille"');
    const a = ligne(html, awa.id);
    expect(a).toContain('data-donnes="20"');
    expect(a).toContain('data-remis="10"');
    expect(a).toContain('data-reste="10"');
    expect(a).toContain('data-exceptions="4"');
    expect(a).toMatch(/>2<\/td>/); // 2 bons (l'annulé ne compte pas)
    expect(a).toContain('>300<');
    expect(ligne(html, moussa.id)).toContain('data-donnes="7"');
    expect(html).toContain(`id="totalFamille" data-donnes="27" data-valeur="${27 * PRIX_SACHET_ESTIME}"`);
  });

  test('membre désactivé : caché sans activité, affiché (désactivé) s’il a pris sur la période', async () => {
    await moussa.update({ actif: false });
    let html = (await page()).text;
    expect(html).not.toContain(`data-membre="${moussa.id}"`);
    // Une dotation avant la désactivation
    await moussa.update({ actif: true });
    await operations.doterAvecBon({ id_carte: carteMoussa.id, quantite: 3, id_user: admin.user.id });
    await moussa.update({ actif: false });
    html = (await page()).text;
    expect(ligne(html, moussa.id)).toContain('data-desactive="1"');
  });
});

describe('périodes', () => {
  test('mois en cours par défaut ; mois dernier ; période libre ; dates invalides', async () => {
    await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 6, id_user: admin.user.id });
    const ancien = await comptes.doterFamille({ id_carte: carteAwa.id, quantite: 11, id_user: admin.user.id });
    const moisDernier = periodePrecedente('mensuel');
    const jourAncien = moisDernier.debut.slice(0, 8) + '15';
    await CarteMouvement.update({ date_operation: new Date(`${jourAncien}T12:00:00Z`) }, { where: { id: ancien.id } });

    expect(ligne((await page()).text, awa.id)).toContain('data-donnes="6"');
    expect(ligne((await page('/membres/statistiques?periode=mois_dernier')).text, awa.id)).toContain('data-donnes="11"');
    const libre = (await page(`/membres/statistiques?periode=libre&du=${moisDernier.debut}&au=${aujourdhui()}`)).text;
    expect(ligne(libre, awa.id)).toContain('data-donnes="17"');
    const jour = (await page(`/membres/statistiques?periode=libre&du=${jourAncien}&au=${jourAncien}`)).text;
    expect(ligne(jour, awa.id)).toContain('data-donnes="11"');

    const erreur = (await page('/membres/statistiques?periode=libre&du=2026-11-20&au=2026-11-01')).text;
    expect(erreur).toContain('data-erreur="1"');
    expect(erreur).toContain('avant la date de fin');
    expect(ligne(erreur, awa.id)).toContain('data-donnes="6"');
  });
});

describe('détail d’un membre', () => {
  test('bons (annulé compris, barré), exceptions, lien de retour avec la même période', async () => {
    const { bon } = await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 15, id_user: admin.user.id });
    const { bon: annule } = await operations.doterAvecBon({ id_carte: carteAwa.id, quantite: 8, id_user: admin.user.id });
    await operations.annulerBonFamille({ id_bon: annule.id, motif: 'membre absent', id_user: admin.user.id });
    await comptes.accorderException({ id_membre: awa.id, quantite: 4, motif: 'invités', id_user: admin.user.id });

    expect((await page('/membres/statistiques?periode=semaine')).text).toContain(`/membres/statistiques/${awa.id}?periode=semaine`);
    const html = (await page(`/membres/statistiques/${awa.id}?periode=semaine`)).text;
    expect(html).toContain('Statistiques — Issa Awa');
    expect(html).toContain(`data-bon="${bon.code}"`);
    expect(html).toMatch(new RegExp(`data-bon="${annule.code}" data-annule=1`));
    expect(html).toContain('membre absent');
    expect(html).toContain('id="exceptionsPeriode"');
    expect(html).toContain('invités');
    expect(html).toContain('<strong>15</strong> sachet(s) donnés en 1 bon(s)');
    expect(html).toContain('href="/membres/statistiques?periode=semaine"');

    const inconnu = await page('/membres/statistiques/99999');
    expect(inconnu.headers.location).toBe('/membres/statistiques');
  });
});

describe('droits', () => {
  test('admin seul ; lien « Statistiques famille » dans le menu de l’admin', async () => {
    const menu = profil => JSON.stringify(construireMenu({ profil, chemin: '/dashboard/index', compteurs: {} }));
    expect(menu('admin')).toContain('/membres/statistiques');
    expect(menu('gestionnaire')).not.toContain('/membres/statistiques');
    for (const role of ['gestionnaire', 'caissier']) {
      const u = await connecterWeb(role);
      expect((await u.agent.get('/membres/statistiques')).headers.location).toBe('/dashboard/index');
      expect((await u.agent.get(`/membres/statistiques/${awa.id}`)).headers.location).toBe('/dashboard/index');
    }
  });
});
