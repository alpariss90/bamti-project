// Étape 4, fonctionnalité 3 : plafonds de la famille (/membres/plafonds/:id, admin seul) — enregistrement (qui et
// quand), vide = pas de plafond, nombres entiers ≥ 1, cohérence jour ≤ semaine ≤ mois, effet immédiat, liste des membres
// (plafonds, pris / reste, « Non réglé », « Peut prendre », « Bloqué »), droits ; « Lire une carte » ouvert aussi à
// l'admin et au gestionnaire (menu Caisse).
const { viderBase, connecterWeb, pageApres, db, fermer } = require('../helpers/base');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const { construireMenu } = require('../../utils/menu');

const { MembreFamille } = db;

let admin;
let membre;
let carte;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true });
  carte = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.user.id }))[0].carte;
});

afterAll(fermer);

const regler = (agent, p) => agent.post(`/membres/plafonds/${membre.id}`).type('form').send(p);
const texte = async (agent, res) => (await pageApres(agent, res)).text;

describe('régler les plafonds (admin)', () => {
  test('enregistrés avec qui et quand ; vide = pas de plafond ; effet immédiat à la caisse', async () => {
    expect((await comptes.disponibleFamille(membre.id)).sansPlafond).toBe(true);
    const page = await texte(admin.agent, await regler(admin.agent, { plafond_jour: 20, plafond_semaine: '', plafond_mois: 300 }));
    expect(page).toContain('enregistrés (effet immédiat)');
    expect(await membre.reload()).toMatchObject({ plafond_jour: 20, plafond_semaine: null, plafond_mois: 300, plafonds_modifies_par: admin.user.id });
    expect(membre.plafonds_modifies_le).not.toBeNull();
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(20);
  });

  test('refus : pas un entier ≥ 1, incohérent (jour ≤ semaine ≤ mois) ; rien n’est changé', async () => {
    expect(await texte(admin.agent, await regler(admin.agent, { plafond_jour: 0 }))).toContain('au moins 1');
    expect(await texte(admin.agent, await regler(admin.agent, { plafond_jour: 2.5 }))).toContain('nombre entier');
    expect(await texte(admin.agent, await regler(admin.agent, { plafond_jour: 20, plafond_semaine: 10 })))
      .toContain('Le plafond de la semaine (10) ne peut pas être plus petit que le plafond du jour (20)');
    expect(await texte(admin.agent, await regler(admin.agent, { plafond_jour: 20, plafond_mois: 15 })))
      .toContain('Le plafond du mois (15) ne peut pas être plus petit que le plafond du jour (20)');
    expect((await membre.reload()).plafond_jour).toBeNull();
  });

  test('tout vider : avertissement, la carte est refusée à la caisse', async () => {
    await membre.update({ plafond_jour: 10 });
    const page = await texte(admin.agent, await regler(admin.agent, { plafond_jour: '', plafond_semaine: '', plafond_mois: '' }));
    expect(page).toContain('refusée à la caisse');
    expect((await comptes.disponibleFamille(membre.id)).sansPlafond).toBe(true);
  });

  test('baisser sous ce qui est déjà pris : bloqué jusqu’à la période suivante', async () => {
    await membre.update({ plafond_jour: 20 });
    await comptes.doterFamille({ id_carte: carte.id, quantite: 15 });
    await regler(admin.agent, { plafond_jour: 10 });
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(0);
  });
});

describe('liste des membres', () => {
  test('« Non réglé », puis plafonds, pris / reste et « Peut prendre » ; « Bloqué » quand épuisé', async () => {
    let html = (await admin.agent.get('/membres/index')).text;
    expect(html).toContain('data-non-regle="1"');
    expect(html).toContain('data-action="plafonds"');

    await regler(admin.agent, { plafond_jour: 20, plafond_semaine: 100 });
    await comptes.doterFamille({ id_carte: carte.id, quantite: 5 });
    html = (await admin.agent.get('/membres/index')).text;
    expect(html).toContain('20 / 100 / —');
    expect(html).toContain('Modifiés le');
    expect(html).toContain(admin.user.nom);
    expect(html).toContain('reste <strong>15</strong>');
    expect(html).toContain('data-autorise="15"');

    await comptes.doterFamille({ id_carte: carte.id, quantite: 15 });
    expect((await admin.agent.get('/membres/index')).text).toContain('data-bloque="1"');
  });
});

describe('droits', () => {
  test('plafonds : admin seul ; « Lire une carte » : caissier, gestionnaire et admin (menu Caisse)', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    const refus = await regler(gestionnaire.agent, { plafond_jour: 50 });
    expect(refus.headers.location).toBe('/dashboard/index');
    expect((await membre.reload()).plafond_jour).toBeNull();

    for (const profil of ['admin', 'gestionnaire', 'caissier']) {
      expect(JSON.stringify(construireMenu({ profil, chemin: '/dashboard/index', compteurs: {} }))).toContain('/caisse-cartes/lire');
    }
    expect((await gestionnaire.agent.get(`/caisse-cartes/lire?numero=${carte.numero}`)).text).toContain(`data-carte="${carte.numero}"`);
  });
});
