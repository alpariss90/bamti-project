// Sauvegarde automatique de la base, jointe au rapport journalier (services/sauvegarde.js, décision du 2026-12-17).
// mysqldump lit seulement bamti_test ; les fichiers vont dans un dossier temporaire ; le mail est simulé.
jest.mock('../../services/rapport/mail', () => ({ envoyerMail: jest.fn() }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { viderBase, connecterWeb, fermer, db } = require('../helpers/base');
const sauvegarde = require('../../services/sauvegarde');
const rapports = require('../../services/rapport');
const { envoyerMail } = require('../../services/rapport/mail');

const { RapportEnvoye } = db;
const ENV = { ...process.env };
// mysqldump du serveur MySQL 8 local (port 3307, décembre 2026), sinon l'ancien XAMPP, sinon celui du PATH
const MYSQLDUMP = ['C:/xampp8/mysql8/bin/mysqldump.exe', 'C:/xampp8/mysql/bin/mysqldump.exe'].find(p => fs.existsSync(p));
// Mêmes réglages que la connexion des tests (config/db.js) : jamais une autre base que bamti_test
const CONNEXION = db.sequelize.config;
let dossier;

beforeEach(async () => {
  await viderBase();
  dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'bamti_sauv_'));
  Object.assign(process.env, {
    BACKUP_DIR: dossier, DB_HOST: CONNEXION.host, DB_PORT: String(CONNEXION.port), DB_USER: CONNEXION.username,
    DB_PASSWORD: CONNEXION.password || '', DB_NAME: 'bamti_test',
    SAUVEGARDE_ACTIF: 'true', SAUVEGARDE_GARDER_JOURS: '30',
  });
  if (MYSQLDUMP) process.env.SAUVEGARDE_MYSQLDUMP = MYSQLDUMP;
  envoyerMail.mockReset();
  envoyerMail.mockResolvedValue(['patron@exemple.ne']);
});

afterEach(() => {
  fs.rmSync(dossier, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in ENV)) delete process.env[k];
  Object.assign(process.env, ENV);
});

afterAll(fermer);

const contenu = chemin => zlib.gunzipSync(fs.readFileSync(chemin)).toString('utf8');

describe('la sauvegarde', () => {
  test('toute la base, compressée en .sql.gz', async () => {
    const s = await sauvegarde.creerSauvegarde(new Date('2026-12-18T01:00:00Z'));
    expect(s.nom).toBe('auto_sauv_18_12_2026_02_00.sql.gz'); // heure de Niamey
    expect(fs.existsSync(s.chemin)).toBe(true);
    expect(s.taille).toBeGreaterThan(0);
    const sql = contenu(s.chemin);
    expect(sql).toContain('CREATE TABLE `rapports_envoyes`');
    expect(sql).toContain('CREATE TABLE `ventes`');
    expect(s.taille).toBeLessThan(Buffer.byteLength(sql) / 3); // vraiment compressée
  });

  test('échec de mysqldump : erreur claire et aucun fichier laissé', async () => {
    process.env.DB_NAME = 'base_qui_n_existe_pas';
    await expect(sauvegarde.creerSauvegarde()).rejects.toThrow('mysqldump a échoué');
    expect(fs.readdirSync(dossier)).toEqual([]);
  });

  test('efface les sauvegardes automatiques de plus de 30 jours, jamais celles faites à la main', async () => {
    const vieux = (Date.now() - 31 * 24 * 3600 * 1000) / 1000;
    const creer = (nom, date) => {
      fs.writeFileSync(path.join(dossier, nom), 'x');
      if (date) fs.utimesSync(path.join(dossier, nom), date, date);
    };
    creer('auto_sauv_01_11_2026_06_00.sql.gz', vieux);
    creer('auto_sauv_17_12_2026_06_00.sql.gz');
    creer('sauv_01_11_2026_10_00.sql', vieux);
    expect(await sauvegarde.nettoyerAnciennes()).toEqual(['auto_sauv_01_11_2026_06_00.sql.gz']);
    expect(fs.readdirSync(dossier).sort()).toEqual(['auto_sauv_17_12_2026_06_00.sql.gz', 'sauv_01_11_2026_10_00.sql']);
  });
});

describe('jointe au rapport journalier (un seul mail par jour)', () => {
  test('le rapport journalier emporte la sauvegarde, notée dans le journal', async () => {
    await rapports.traiterRapportAutomatique('journalier');
    expect(envoyerMail).toHaveBeenCalledTimes(1);
    const { html, autresPiecesJointes } = envoyerMail.mock.calls[0][0];
    expect(autresPiecesJointes).toHaveLength(1);
    expect(autresPiecesJointes[0].filename).toMatch(/^auto_sauv_.*\.sql\.gz$/);
    expect(fs.existsSync(autresPiecesJointes[0].path)).toBe(true);
    expect(html).toContain('Sauvegarde complète de la base jointe');

    const ligne = await RapportEnvoye.findOne({ where: { type: 'journalier' } });
    expect(ligne.statut).toBe('envoye');
    expect(ligne.sauvegarde_fichier).toBe(autresPiecesJointes[0].filename);
    expect(ligne.sauvegarde_taille).toBeGreaterThan(0);
    expect(ligne.sauvegarde_erreur).toBeNull();
  });

  test('les rapports hebdomadaire et mensuel ne portent pas de sauvegarde', async () => {
    await rapports.traiterRapportAutomatique('hebdomadaire');
    expect(envoyerMail.mock.calls[0][0].autresPiecesJointes).toEqual([]);
    expect(fs.readdirSync(dossier)).toEqual([]);
  });

  test('interrupteur SAUVEGARDE_ACTIF absent : rapport seul', async () => {
    delete process.env.SAUVEGARDE_ACTIF;
    await rapports.traiterRapportAutomatique('journalier');
    expect(envoyerMail.mock.calls[0][0].autresPiecesJointes).toEqual([]);
    const ligne = await RapportEnvoye.findOne({ where: { type: 'journalier' } });
    expect(ligne.sauvegarde_fichier).toBeNull();
  });

  test('sauvegarde en échec : le rapport part quand même, avec une alerte', async () => {
    process.env.DB_NAME = 'base_qui_n_existe_pas';
    await rapports.traiterRapportAutomatique('journalier');
    const { html, autresPiecesJointes } = envoyerMail.mock.calls[0][0];
    expect(autresPiecesJointes).toEqual([]);
    expect(html).toContain('la sauvegarde de la base a échoué');
    const ligne = await RapportEnvoye.findOne({ where: { type: 'journalier' } });
    expect(ligne.statut).toBe('envoye');
    expect(ligne.sauvegarde_erreur).toContain('mysqldump a échoué');
  });

  test('mail en échec : noté, la sauvegarde reste sur le serveur', async () => {
    envoyerMail.mockRejectedValue(new Error('SMTP injoignable'));
    await rapports.traiterRapportAutomatique('journalier');
    const ligne = await RapportEnvoye.findOne({ where: { type: 'journalier' } });
    expect(ligne.statut).toBe('echec');
    expect(ligne.sauvegarde_fichier).toMatch(/^auto_sauv_/);
    expect(fs.existsSync(path.join(dossier, ligne.sauvegarde_fichier))).toBe(true);
  });
});

describe('pages', () => {
  test('« Sauvegardes » : fichiers .sql.gz listés et état de la sauvegarde automatique', async () => {
    process.env.RAPPORT_ACTIF = 'true';
    await rapports.traiterRapportAutomatique('journalier');
    const ligne = await RapportEnvoye.findOne({ where: { type: 'journalier' } });
    const { agent } = await connecterWeb('admin');
    const page = await agent.get('/backup/liste');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Sauvegarde automatique');
    expect(page.text).toContain('sauvegarde envoyée');
    expect(page.text).toContain(ligne.sauvegarde_fichier);
  });

  test('« Sauvegardes » : interrupteur coupé, la page le dit', async () => {
    delete process.env.SAUVEGARDE_ACTIF;
    const { agent } = await connecterWeb('admin');
    const page = await agent.get('/backup/liste');
    expect(page.text).toContain('Sauvegarde automatique désactivée');
  });

  test('« Rapports » : colonne « Sauvegarde de la base »', async () => {
    await rapports.traiterRapportAutomatique('journalier');
    const { agent } = await connecterWeb('admin');
    const page = await agent.get('/rapports/index');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Sauvegarde de la base');
    expect(page.text).toContain('Jointe');
  });
});
