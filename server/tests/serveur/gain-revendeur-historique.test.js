// Gain du revendeur, fonctionnalité 2 (décisions du 2026-12-29) : historique du gain par sachet.
// Gain = sachets VENDUS × taux en vigueur à la date de chaque vente (payée ou non) ; un nouveau taux vaut à partir
// d'aujourd'hui ; le passé garde l'ancien. services/gainRevendeur.js, table revendeur_taux_gain (SQL z4),
// controllers/revendeurController.js, revendeurRecetteController.js, mobileDataController.js (recettes).
const { viderBase, connecterWeb, connecterMobile, request, app, db, fermer } = require('../helpers/base');
const { aujourdhui, ajouterJours } = require('../../services/rapport/periode');
const gainRevendeur = require('../../services/gainRevendeur');

const { Revendeur, RevendeurTauxGain, VenteTmp, PaiementTmp, ClientTmp } = db;

const jour = aujourdhui();
const HIER = ajouterJours(jour, -1);
const AVANT_HIER = ajouterJours(jour, -2);

let admin;
let mob;
let fiche;

const texte = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function modifier(champs) {
  return admin.agent.post('/revendeurs/createOrUpdate').type('form').send({
    id: fiche.id, nom: fiche.nom, prenom: fiche.prenom, telephone: fiche.telephone || '', adresse: '', ...champs,
  });
}

// Ventes du téléphone : payée, échelonnée, « Pas payé » — toutes comptent dans le gain
async function vente(date, quantite, paye) {
  const v = await VenteTmp.create({ type_vente: 'livrer', quantite, type_paiement: paye === quantite * 350 ? 'total' : 'echellonner',
    montant: quantite * 350, prix_unitaire: 350, date_vente: date, id_client: 10001, user: mob.user.id });
  if (paye) await PaiementTmp.create({ id_vente: v.id, montant: paye, date });
  return v;
}

const recetteApp = (debut, fin) => request(app).get(`/api/mobile/recette/periode?date_debut=${debut}&date_fin=${fin}`)
  .set('Authorization', `Bearer ${mob.token}`);
const recetteWeb = (debut, fin) => admin.agent.get(`/revendeurs/recette/periode?id_revendeur=${fiche.id}&date_debut=${debut}&date_fin=${fin}`);

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin', { nom: 'Patron Admin' });
  mob = await connecterMobile({ nom: 'Ali Moussa' });
  // Revendeur d'avant la mise à jour : ligne « depuis le début » posée par le SQL z4
  fiche = await Revendeur.create({ nom: 'Moussa', prenom: 'Ali', telephone: '90000001', id_user: mob.user.id, gain_par_sachet: 5 });
  await gainRevendeur.initialiser({ idRevendeur: fiche.id, taux: 5 });
  await ClientTmp.create({ id: 10001, nom: 'Client', prenom: 'Téléphone' });
});

afterAll(fermer);

describe('règles du taux', () => {
  test('taux en vigueur à une date : dernière ligne commencée, la première avant tout, le taux actuel sans historique', () => {
    const lignes = [{ taux: 5, date_debut: '2000-01-01' }, { taux: 7, date_debut: '2026-12-10' }, { taux: 8, date_debut: '2026-12-20' }];
    expect(gainRevendeur.tauxA(lignes, '1999-05-01')).toBe(5);
    expect(gainRevendeur.tauxA(lignes, '2026-12-09')).toBe(5);
    expect(gainRevendeur.tauxA(lignes, '2026-12-10')).toBe(7);
    expect(gainRevendeur.tauxA(lignes, '2026-12-19')).toBe(7);
    expect(gainRevendeur.tauxA(lignes, '2026-12-25')).toBe(8);
    expect(gainRevendeur.tauxA([], '2026-12-25', 6)).toBe(6);
    const { total, detail } = gainRevendeur.calculer(
      [{ quantite: 40, date_vente: '2026-12-09' }, { quantite: 20, date_vente: '2026-12-15' }, { quantite: 10, date_vente: '2026-12-16' }], lignes);
    expect(total).toBe(40 * 5 + 30 * 7);
    expect(gainRevendeur.texteDetail(detail)).toBe('40 sachets × 5 F + 30 sachets × 7 F');
  });
});

describe('changer le gain par sachet', () => {
  test('création d\'un revendeur sur le web : une ligne « depuis le début »', async () => {
    await admin.agent.post('/revendeurs/createOrUpdate').type('form')
      .send({ nom: 'Issa', prenom: 'Awa', telephone: '90000002', adresse: '', gain_par_sachet: 6 });
    const nouveau = await Revendeur.findOne({ where: { telephone: '90000002' } });
    const lignes = await RevendeurTauxGain.findAll({ where: { id_revendeur: nouveau.id }, raw: true });
    expect(lignes).toEqual([expect.objectContaining({ taux: 6, date_debut: gainRevendeur.DATE_ORIGINE, id_user: admin.user.id })]);
  });

  test('5 F → 7 F : nouvelle ligne d\'aujourd\'hui ; le même taux ou un autre champ ne crée rien', async () => {
    await modifier({ gain_par_sachet: 7 });
    await modifier({ gain_par_sachet: 7, adresse: 'Marché' });
    const lignes = await RevendeurTauxGain.findAll({ where: { id_revendeur: fiche.id }, order: [['date_debut', 'ASC']], raw: true });
    expect(lignes.map(l => [l.taux, l.date_debut, l.id_user])).toEqual([[5, gainRevendeur.DATE_ORIGINE, null], [7, jour, admin.user.id]]);
    expect((await Revendeur.findByPk(fiche.id)).gain_par_sachet).toBe(7);
  });

  test('plusieurs changements le même jour : le dernier compte (une seule ligne du jour)', async () => {
    await modifier({ gain_par_sachet: 7 });
    await modifier({ gain_par_sachet: 8 });
    const duJour = await RevendeurTauxGain.findAll({ where: { id_revendeur: fiche.id, date_debut: jour } });
    expect(duJour).toHaveLength(1);
    expect(duJour[0].taux).toBe(8);
  });

  test('revendeur sans historique (SQL z4 oublié) : son ancien taux est d\'abord gardé pour le passé', async () => {
    await RevendeurTauxGain.destroy({ where: {} });
    await modifier({ gain_par_sachet: 7 });
    const lignes = await RevendeurTauxGain.findAll({ where: { id_revendeur: fiche.id }, order: [['date_debut', 'ASC']], raw: true });
    expect(lignes.map(l => [l.taux, l.date_debut])).toEqual([[5, gainRevendeur.DATE_ORIGINE], [7, jour]]);
  });
});

describe('recettes : chaque vente garde le taux de sa date', () => {
  test('changer le taux ne modifie pas le passé (application et web)', async () => {
    await vente(AVANT_HIER, 40, 0);          // « Pas payé »
    await vente(HIER, 20, 1000);             // échelonnée
    const avant = (await recetteApp(AVANT_HIER, HIER)).body.totaux;
    expect(avant.gainRevendeur).toBe(300);   // 60 × 5

    await modifier({ gain_par_sachet: 7 });
    await vente(jour, 10, 3500);             // payée, au nouveau taux

    const passe = (await recetteApp(AVANT_HIER, HIER)).body.totaux;
    expect(passe.gainRevendeur).toBe(300);   // inchangé
    const tout = (await recetteApp(AVANT_HIER, jour)).body;
    expect(tout.totaux.gainRevendeur).toBe(60 * 5 + 10 * 7);
    expect(tout.totaux.totalEncaisse).toBe(4500); // l'argent encaissé n'entre pas dans le gain
    expect(tout.totaux.detailGain).toEqual([{ taux: 5, quantite: 60, gain: 300 }, { taux: 7, quantite: 10, gain: 70 }]);
    expect(tout.ventes.find(v => v.quantite === 10)).toMatchObject({ taux: 7, gain: 70 });

    const web = texte((await recetteWeb(AVANT_HIER, jour)).text);
    expect(web).toContain('370 F Gain revendeur (60 sachets × 5 F + 10 sachets × 7 F)');
    expect(texte((await recetteWeb(AVANT_HIER, HIER)).text)).toContain('300 F Gain revendeur (60 sachets × 5 F)');
  });

  test('une vente d\'hier arrivée aujourd\'hui au serveur (téléphone sans réseau) garde le taux d\'hier', async () => {
    await modifier({ gain_par_sachet: 7 });
    await vente(HIER, 30, 0);
    const t = (await recetteApp(HIER, jour)).body.totaux;
    expect(t.gainRevendeur).toBe(150);
  });

  test('recette du jour : nouveau taux dès aujourd\'hui, ventes du jour comprises', async () => {
    await vente(jour, 10, 3500);
    await modifier({ gain_par_sachet: 7 });
    const t = (await request(app).get('/api/mobile/recette/jour').set('Authorization', `Bearer ${mob.token}`)).body.totaux;
    expect(t.gainRevendeur).toBe(70);
    expect(texte((await admin.agent.get(`/revendeurs/recette/jour?id_revendeur=${fiche.id}`)).text))
      .toContain('70 F Gain revendeur (10 sachets × 7 F)');
  });
});

describe('fiche du revendeur', () => {
  test('historique affiché, du plus récent au plus ancien, avec l\'auteur', async () => {
    await modifier({ gain_par_sachet: 7 });
    const page = texte((await admin.agent.get(`/revendeurs/detail/${fiche.id}`)).text);
    expect(page).toContain('Historique du gain par sachet');
    const dateFR = jour.split('-').reverse().join('/');
    expect(page).toMatch(new RegExp(`${dateFR} 7 F Patron Admin Depuis le début 5 F —`));
  });
});
