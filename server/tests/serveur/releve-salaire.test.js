// Relevé de salaire du mois (Paie → Avances & retenues, demande du 2026-11-30) : bloc « Relevés du mois » (tous les
// agents actifs, même sans ligne), relevé A5 par agent et « tous les relevés » ; calcul identique à la paie
// (base − retenues − jours non payés + gratifications − crédits) ; PROVISOIRE avant la génération, chiffres figés après ;
// montant négatif signalé ; admin seul.
const { viderBase, connecterWeb, db, fermer } = require('../helpers/base');

const { Personnel, MontantPersonnel, PersonnelAvance, Profil } = db;

let admin;
let ali;
let awa;

const MOIS = 11;
const ANNEE = 2026;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  const chauffeur = await Profil.create({ libelle: 'Chauffeur' });
  ali = await Personnel.create({ nom: 'Issa', prenom: 'Ali', telephone: '90000001', id_profil: chauffeur.id, etat: true });
  awa = await Personnel.create({ nom: 'Moussa', prenom: 'Awa', telephone: '90000002', etat: true });
  await Personnel.create({ nom: 'Zakari', prenom: 'Parti', telephone: '90000003', etat: false });
  await MontantPersonnel.create({ id_personnel: ali.id, salaire: 80000 });
  await MontantPersonnel.create({ id_personnel: awa.id, salaire: 60000 });
  const ligne = (type, montant, jour, observation) => PersonnelAvance.create({
    id_personnel: ali.id, mois: MOIS, annee: ANNEE, jour, type, observation,
    montant: type === 'gratification' ? montant : -montant,
  });
  await ligne('credit', 20000, 5, 'Avance pour loyer');
  await ligne('jours_non_payes', 5000, 12, '2 jours d’absence');
  await ligne('retenue', 2000, 15, 'Casse');
  await ligne('gratification', 10000, 20, 'Prime de fin d’année');
  // Autre mois : ne doit pas compter
  await PersonnelAvance.create({ id_personnel: ali.id, mois: 10, annee: ANNEE, jour: 3, type: 'credit', observation: 'octobre', montant: -999 });
});

afterAll(fermer);

const page = (url) => admin.agent.get(url);
const ligneAgent = (html, id) => html.match(new RegExp(`<tr data-releve="${id}">[\\s\\S]*?</tr>`))[0];

describe('bloc « Relevés du mois »', () => {
  test('tous les agents actifs, totaux et à payer ; provisoire ; boutons', async () => {
    const html = (await page(`/personnel_avance/index?mois_releve=${MOIS}&annee_releve=${ANNEE}`)).text;
    expect(html).toContain('id="relevesMois"');
    expect(html).toContain('Provisoire');
    expect(ligneAgent(html, ali.id)).toContain('data-a-payer="63000"'); // 80 000 − 5 000 − 2 000 + 10 000 − 20 000
    expect(ligneAgent(html, ali.id)).toContain('Chauffeur');
    expect(ligneAgent(html, awa.id)).toContain('data-a-payer="60000"');
    expect(html).not.toContain('Zakari');
    expect(html).toContain(`/personnel_avance/releve/${ali.id}?mois=${MOIS}&annee=${ANNEE}`);
    expect(html).toContain(`/personnel_avance/releves?mois=${MOIS}&annee=${ANNEE}`);
  });

  test('mois invalide : message, mois en cours affiché', async () => {
    const html = (await page('/personnel_avance/index?mois_releve=13&annee_releve=2026')).text;
    expect(html).toContain('data-erreur-releve="1"');
    expect(html).toContain('Mois invalide.');
  });
});

describe('relevé imprimé', () => {
  test('lignes datées avec observation, dans les bonnes rubriques ; total ; PROVISOIRE', async () => {
    const html = (await page(`/personnel_avance/releve/${ali.id}?mois=${MOIS}&annee=${ANNEE}`)).text;
    expect(html).toContain('Relevé de salaire');
    expect(html).toContain('Novembre 2026');
    expect(html).toContain('Issa Ali');
    expect(html).toContain('data-provisoire="1"');
    expect(html).toContain('data-base="80000"');
    expect(html).toContain('05/11/2026 · Crédit · Avance pour loyer');
    expect(html).toContain('12/11/2026 · Jours non payés');
    expect(html).toContain('20/11/2026 · Gratification · Prime de fin d’année');
    expect(html).toContain('data-salaire-mois="73000"');
    expect(html).toContain('data-a-payer="63000"');
    expect(html).not.toContain('octobre');
    expect(html).not.toContain('data-negatif');
  });

  test('« Imprimer tous les relevés » : un relevé par agent actif', async () => {
    const html = (await page(`/personnel_avance/releves?mois=${MOIS}&annee=${ANNEE}`)).text;
    expect(html.match(/<div class="page" data-releve=/g)).toHaveLength(2);
    expect(html).toContain('Aucune'); // Awa n'a aucune ligne
  });

  test('après la génération de la paie : chiffres figés, plus « provisoire »', async () => {
    const res = await admin.agent.post('/salaire/execute').type('form').send({ mois: MOIS, annee: ANNEE, btn_salaire: 'execute' });
    expect(res.status).toBe(302);
    await MontantPersonnel.update({ salaire: 99000 }, { where: { id_personnel: ali.id } });
    const html = (await page(`/personnel_avance/releve/${ali.id}?mois=${MOIS}&annee=${ANNEE}`)).text;
    expect(html).not.toContain('data-provisoire');
    expect(html).toContain('data-base="80000"');
    expect(html).toContain('data-a-payer="63000"');
    expect(html).toContain('Paie générée le');
    expect((await page(`/personnel_avance/index?mois_releve=${MOIS}&annee_releve=${ANNEE}`)).text).toContain('Paie générée');
  });

  test('montant négatif signalé en rouge', async () => {
    await PersonnelAvance.create({ id_personnel: awa.id, mois: MOIS, annee: ANNEE, jour: 2, type: 'credit', observation: 'Gros crédit', montant: -100000 });
    const html = (await page(`/personnel_avance/releve/${awa.id}?mois=${MOIS}&annee=${ANNEE}`)).text;
    expect(html).toContain('data-a-payer="-40000"');
    expect(html).toContain('data-negatif="1"');
  });

  test('agent introuvable ; gestionnaire refusé', async () => {
    expect((await page(`/personnel_avance/releve/99999?mois=${MOIS}&annee=${ANNEE}`)).headers.location).toBe('/personnel_avance/index');
    const gestionnaire = await connecterWeb('gestionnaire');
    expect((await gestionnaire.agent.get(`/personnel_avance/releve/${ali.id}?mois=${MOIS}&annee=${ANNEE}`)).status).toBe(302);
    expect((await gestionnaire.agent.get(`/personnel_avance/releve/${ali.id}?mois=${MOIS}&annee=${ANNEE}`)).headers.location).not.toContain('/personnel_avance');
  });
});
