// Services de l'usine, fonctionnalité 1 (2026-12-12) : une personne du profil usine ne fait une opération que pendant
// son service ouvert (ouvert par le gestionnaire / l'admin, terminé par la personne, confirmé par le gestionnaire /
// l'admin) ; interrupteur config/usine.js ; tablette (API /api/scan) et web ; gestionnaire jamais soumis.
const crypto = require('crypto');
const { viderBase, creerUtilisateur, connecterWeb, pageApres, request, app, MOT_DE_PASSE, db, fermer } = require('../helpers/base');
const { aujourdhui } = require('../../services/rapport/periode');
const stockEau = require('../../services/stockEau');
const serviceUsine = require('../../services/serviceUsine');
const CONFIG = require('../../config/usine');
const STOCK = require('../../config/stock');

const { ServiceUsine, StockSachetEntree } = db;

const uuid = () => crypto.randomUUID();
const physique = async () => (await stockEau.calculerStocks()).physique;
const PAS_OUVERT = 'Votre service n’est pas ouvert';

async function connecterScan(profil) {
  const user = await creerUtilisateur(profil);
  const res = await request(app).post('/api/scan/auth/login').send({ login: user.login, password: MOT_DE_PASSE });
  return { user, res, token: res.body.token };
}
const api = (methode, chemin, token, corps) => {
  const r = request(app)[methode](`/api/scan${chemin}`).set('Authorization', `Bearer ${token}`);
  return corps ? r.send(corps) : r;
};
const produire = (token, extra = {}) => api('post', '/production', token, { uuid: uuid(), quantite: 100, ...extra });

let issa;
let gestionnaire;
let admin;

beforeEach(async () => {
  await viderBase();
  STOCK.bonsActifs = true;
  CONFIG.servicesActifs = true;
  issa = await connecterScan('usine');
  gestionnaire = await connecterScan('gestionnaire');
  admin = await creerUtilisateur('admin');
  await StockSachetEntree.create({ quantite: 5000, date_production: aujourdhui(), observation: 'production test' });
});

afterEach(() => {
  STOCK.bonsActifs = false;
  CONFIG.servicesActifs = false;
});

afterAll(fermer);

describe('interrupteur et personnes concernées', () => {
  test('règle pas active : l’usine travaille sans service (comme avant)', async () => {
    CONFIG.servicesActifs = false;
    expect((await produire(issa.token)).status).toBe(200);
  });

  test('règle active, pas de service : toute opération refusée (403, SERVICE_FERME) ; la consultation reste possible', async () => {
    const res = await produire(issa.token);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'SERVICE_FERME' });
    expect(res.body.message).toContain(PAS_OUVERT);
    expect((await api('post', '/pertes', issa.token, { uuid: uuid(), quantite: 5, motif: 'percé' })).status).toBe(403);
    expect((await api('post', '/sync', issa.token, { operations: [] })).status).toBe(403);
    expect((await api('get', '/stock', issa.token)).status).toBe(200);
    expect(await physique()).toBe(5000);
  });

  test('le gestionnaire (saisie de secours) n’est jamais soumis au service', async () => {
    expect((await produire(gestionnaire.token)).status).toBe(200);
  });
});

describe('ouvrir, terminer, annuler la fin, confirmer', () => {
  test('parcours complet : ouvert → travaille → fin demandée (bloqué) → annulée → refin → confirmé', async () => {
    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    expect(s).toMatchObject({ statut: 'ouvert', stock_debut: 5000, id_user_ouverture: gestionnaire.user.id });
    expect((await produire(issa.token)).status).toBe(200);

    let r = await api('post', '/service/terminer', issa.token);
    expect(r.body.etat.service).toMatchObject({ statut: 'fin_demandee' });
    r = await produire(issa.token);
    expect(r.status).toBe(403);
    expect(r.body.message).toContain('Vous avez terminé votre service');

    r = await api('post', '/service/annuler-fin', issa.token);
    expect(r.body.etat.service.statut).toBe('ouvert');
    expect((await produire(issa.token)).status).toBe(200);
    expect((await s.reload()).nb_annulations_fin).toBe(1);

    await api('post', '/service/terminer', issa.token);
    await serviceUsine.confirmer({ id_service: s.id, par: admin.id, commentaire: 'RAS' });
    expect(await s.reload()).toMatchObject({ statut: 'ferme', stock_fin: 5200, id_user_fermeture: admin.id, commentaire: 'RAS' });

    // Après la confirmation : plus d'annulation possible ; il faut un nouveau service
    r = await api('post', '/service/annuler-fin', issa.token);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('déjà été fermé par le gestionnaire');
    expect((await produire(issa.token)).body.message).toContain(PAS_OUVERT);
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    expect((await produire(issa.token)).status).toBe(200);
    expect(await ServiceUsine.count()).toBe(2);
  });

  test('pas de fermeture directe : confirmer exige que la personne ait terminé', async () => {
    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    await expect(serviceUsine.confirmer({ id_service: s.id, par: admin.id })).rejects.toThrow('Terminer mon service');
    expect((await s.reload()).statut).toBe('ouvert');
  });

  test('un seul service non fermé par personne ; plusieurs personnes en même temps', async () => {
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    await expect(serviceUsine.ouvrir({ id_user: issa.user.id, par: admin.id })).rejects.toThrow('déjà un service ouvert');
    await serviceUsine.demanderFin({ id_user: issa.user.id });
    await expect(serviceUsine.ouvrir({ id_user: issa.user.id, par: admin.id })).rejects.toThrow('confirmez d’abord sa fermeture');
    const malan = await creerUtilisateur('usine');
    await serviceUsine.ouvrir({ id_user: malan.id, par: admin.id });
    expect(await ServiceUsine.count({ where: { statut: 'ouvert' } })).toBe(1);
    expect(await ServiceUsine.count()).toBe(2);
  });

  test('ouvrir : seulement pour une personne active du profil usine', async () => {
    await expect(serviceUsine.ouvrir({ id_user: gestionnaire.user.id, par: admin.id })).rejects.toThrow('profil « usine »');
    const ancien = await creerUtilisateur('usine', { isActive: false });
    await expect(serviceUsine.ouvrir({ id_user: ancien.id, par: admin.id })).rejects.toThrow('désactivé');
  });

  test('terminer ou annuler deux fois (renvoi après une coupure) : sans effet de plus', async () => {
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    await api('post', '/service/terminer', issa.token);
    expect((await api('post', '/service/terminer', issa.token)).status).toBe(200);
    await api('post', '/service/annuler-fin', issa.token);
    expect((await api('post', '/service/annuler-fin', issa.token)).body.etat.service.statut).toBe('ouvert');
    expect((await ServiceUsine.findOne()).nb_annulations_fin).toBe(1);
  });
});

describe('tablette : état du service, heure des opérations hors ligne', () => {
  test('la connexion et GET /service donnent l’état du service', async () => {
    expect(issa.res.body.service).toEqual({ actif: true, soumis: true, service: null });
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    const r = await api('get', '/service', issa.token);
    expect(r.body.etat).toMatchObject({ soumis: true, service: { statut: 'ouvert' } });
    expect(gestionnaire.res.body.service).toMatchObject({ soumis: false, service: null });
  });

  test('opération faite hors ligne avant l’ouverture du service : refusée ; pendant : acceptée', async () => {
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: gestionnaire.user.id });
    const avant = await produire(issa.token, { date_operation: new Date(Date.now() - 3600 * 1000).toISOString() });
    expect(avant.status).toBe(400);
    expect(avant.body.message).toContain('avant l’ouverture de votre service');
    const pendant = await produire(issa.token, { date_operation: new Date(Date.now() - 60 * 1000).toISOString() });
    expect(pendant.status).toBe(200);
  });
});

describe('web', () => {
  test('une action web du profil usine exige son service ouvert', async () => {
    const malan = await connecterWeb('usine');
    let res = await malan.agent.post('/journees-revendeur/charger').type('form').send({ id_chargement: 999 });
    expect((await pageApres(malan.agent, res)).text).toContain(PAS_OUVERT);

    await serviceUsine.ouvrir({ id_user: malan.user.id, par: gestionnaire.user.id });
    res = await malan.agent.post('/journees-revendeur/charger').type('form').send({ id_chargement: 999 });
    expect((await pageApres(malan.agent, res)).text).not.toContain(PAS_OUVERT);
  });

  test('connexion, consultation et mot de passe restent libres', async () => {
    const malan = await connecterWeb('usine');
    expect((await malan.agent.get('/journees-revendeur/index')).status).toBe(200);
    const res = await malan.agent.post('/mdp/valide-change-password').type('form').send({});
    expect((await pageApres(malan.agent, res)).text).not.toContain(PAS_OUVERT);
  });
});

// ── Fonctionnalité 2 : page web « Services de l'usine » (gestionnaire, admin) ──
describe('page « Services de l’usine »', () => {
  const page = agent => agent.get('/services-usine/index');
  const ouvrirWeb = (agent, idUser) => agent.post('/services-usine/ouvrir').type('form').send({ id_user: idUser });
  const ligne = (texte, id) => texte.slice(texte.indexOf(`id="personne-${id}"`), texte.indexOf('</tr>', texte.indexOf(`id="personne-${id}"`)));

  test('droits : gestionnaire et admin ; usine, caissier, magasinier refusés ; lien et pastille dans le menu', async () => {
    const g = await connecterWeb('gestionnaire');
    const a = await connecterWeb('admin');
    expect((await page(g.agent)).status).toBe(200);
    expect((await page(a.agent)).status).toBe(200);
    for (const profil of ['usine', 'caissier', 'magasinier']) {
      const autre = await connecterWeb(profil);
      const res = await page(autre.agent);
      expect(res.status).toBe(302);
      const refus = await autre.agent.post('/services-usine/ouvrir').type('form').send({ id_user: issa.user.id });
      expect(refus.status).toBe(302);
    }
    expect(await ServiceUsine.count()).toBe(0);

    await serviceUsine.ouvrir({ id_user: issa.user.id, par: g.user.id });
    await serviceUsine.demanderFin({ id_user: issa.user.id });
    const texte = (await page(g.agent)).text;
    expect(texte).toContain('href="/services-usine/index"');
    expect(texte).toMatch(/Services de l’usine\s*<\/span>\s*<span class="badge-menu">1<\/span>|Services de l’usine[\s\S]{0,200}badge-menu">1</);
  });

  test('ouvrir le service d’une personne : ligne « En service », double ouverture refusée avec un message', async () => {
    const g = await connecterWeb('gestionnaire');
    let texte = (await page(g.agent)).text;
    expect(ligne(texte, issa.user.id)).toContain('Pas de service');
    expect(ligne(texte, issa.user.id)).toContain('data-test="ouvrir"');

    let res = await ouvrirWeb(g.agent, issa.user.id);
    texte = (await pageApres(g.agent, res)).text;
    expect(texte).toContain(`Service de ${issa.user.nom} ouvert.`);
    expect(ligne(texte, issa.user.id)).toContain('En service');
    expect(ligne(texte, issa.user.id)).not.toContain('data-test="ouvrir"');
    expect(ligne(texte, issa.user.id)).toContain('Attend « Terminer mon service »');
    const s = await ServiceUsine.findOne({ where: { id_user: issa.user.id } });
    expect(s.id_user_ouverture).toBe(g.user.id);
    expect(s.stock_debut).toBe(await physique());

    res = await ouvrirWeb(g.agent, issa.user.id);
    expect((await pageApres(g.agent, res)).text).toContain('a déjà un service ouvert');
    expect(await ServiceUsine.count()).toBe(1);

    // Pas une personne de l'usine
    res = await ouvrirWeb(g.agent, gestionnaire.user.id);
    expect((await pageApres(g.agent, res)).text).toContain('Seule une personne du profil « usine » a un service.');
  });

  test('confirmer : refusé tant que la personne n’a pas terminé ; après « Terminer mon service » → fermé, avec commentaire', async () => {
    const a = await connecterWeb('admin');
    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: a.user.id });
    let res = await a.agent.post(`/services-usine/confirmer/${s.id}`).type('form').send({});
    expect((await pageApres(a.agent, res)).text).toContain('doit d’abord toucher « Terminer mon service »');
    expect((await s.reload()).statut).toBe('ouvert');

    expect((await api('post', '/service/terminer', issa.token)).status).toBe(200);
    let texte = (await page(a.agent)).text;
    expect(ligne(texte, issa.user.id)).toContain('Fin demandée');
    expect(ligne(texte, issa.user.id)).toContain('data-test="confirmer"');
    expect(ligne(texte, issa.user.id)).toContain('table-warning');

    res = await a.agent.post(`/services-usine/confirmer/${s.id}`).type('form').send({ commentaire: 'relève de 18 h' });
    texte = (await pageApres(a.agent, res)).text;
    expect(texte).toContain(`Service de ${issa.user.nom} fermé.`);
    expect(ligne(texte, issa.user.id)).toContain('Pas de service');
    await s.reload();
    expect(s).toMatchObject({ statut: 'ferme', id_user_fermeture: a.user.id, commentaire: 'relève de 18 h' });
    // Historique
    const histo = texte.slice(texte.indexOf(`id="service-${s.id}"`));
    expect(histo).toContain('Fermé');
    expect(histo).toContain('relève de 18 h');

    // Déjà fermé
    res = await a.agent.post(`/services-usine/confirmer/${s.id}`).type('form').send({});
    expect((await pageApres(a.agent, res)).text).toContain('Ce service est déjà fermé.');
  });

  test('plusieurs personnes : fins demandées en premier ; historique filtré par personne et par période', async () => {
    const g = await connecterWeb('gestionnaire');
    const awa = await connecterScan('usine');
    await serviceUsine.ouvrir({ id_user: issa.user.id, par: g.user.id });
    await serviceUsine.ouvrir({ id_user: awa.user.id, par: g.user.id });
    await serviceUsine.demanderFin({ id_user: awa.user.id });
    const texte = (await page(g.agent)).text;
    expect(texte.indexOf(`id="personne-${awa.user.id}"`)).toBeLessThan(texte.indexOf(`id="personne-${issa.user.id}"`));

    const filtre = (await g.agent.get(`/services-usine/index?personne=${awa.user.id}`)).text;
    const histo = filtre.slice(filtre.indexOf('id="tableHistorique"'));
    expect(histo).toContain(awa.user.nom);
    expect(histo).not.toContain(issa.user.nom);

    const ancien = (await g.agent.get('/services-usine/index?du=2020-01-01&au=2020-01-31')).text;
    expect(ancien).toContain('Aucun service sur cette période.');
  });

  test('règle pas en route : message sur la page, ouverture quand même possible', async () => {
    CONFIG.servicesActifs = false;
    const g = await connecterWeb('gestionnaire');
    expect((await page(g.agent)).text).toContain('data-test="regle-arretee"');
    await ouvrirWeb(g.agent, issa.user.id);
    expect(await ServiceUsine.count({ where: { statut: 'ouvert' } })).toBe(1);
  });
});

// ── Fonctionnalité 3 : rapport d'un service (page imprimable / PDF) ──
describe('rapport d’un service', () => {
  const rapportDe = (agent, id) => agent.get(`/services-usine/rapport/${id}`);
  const operations = texte => texte.slice(texte.indexOf('id="tableOperations"'), texte.indexOf('</table>', texte.indexOf('id="tableOperations"')));

  test('toutes les opérations de la personne pendant son service, totaux, stock au début et à la fin', async () => {
    const g = await connecterWeb('gestionnaire');
    const awa = await connecterScan('usine');
    const client = await db.Client.create({ nom: 'Client', prenom: 'Rapport', telephone: '90000001' });
    const bon = await stockEau.creerBon({ origine_type: 'vente', origine_id: 1, id_client: client.id, beneficiaire: 'Moussa Ali', quantite: 100, id_user: issa.user.id });

    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: g.user.id });
    await serviceUsine.ouvrir({ id_user: awa.user.id, par: g.user.id });
    expect((await produire(issa.token, { quantite: 300 })).status).toBe(200);
    expect((await api('post', '/bons/enlever', issa.token, { code: bon.code, quantite: 40, uuid: uuid() })).status).toBe(200);
    expect((await api('post', '/bons/retourner', issa.token, { code: bon.code, quantite: 10, uuid: uuid(), motif: 'client absent' })).status).toBe(200);
    expect((await api('post', '/pertes', issa.token, { uuid: uuid(), quantite: 5, motif: 'sachets percés' })).status).toBe(200);
    // Opération d'une autre personne : pas dans le rapport d'Issa
    expect((await produire(awa.token, { quantite: 777 })).status).toBe(200);

    // Service en cours : rapport jusqu'à maintenant
    let texte = (await rapportDe(g.agent, s.id)).text;
    expect(texte).toContain('data-test="en-cours"');
    expect(texte).toContain(`Rapport de service — ${issa.user.nom}`);

    await api('post', '/service/terminer', issa.token);
    await serviceUsine.confirmer({ id_service: s.id, par: g.user.id, commentaire: 'RAS' });
    texte = (await rapportDe(g.agent, s.id)).text;
    expect(texte).not.toContain('data-test="en-cours"');
    const ops = operations(texte);
    expect(ops).toContain('Production');
    expect(ops).toContain('Sortie de sachets');
    expect(ops).toContain('Moussa Ali');
    expect(ops).toContain('Retour de sachets');
    expect(ops).toContain('Perte ou casse');
    expect(ops).toContain('sachets percés');
    expect(ops).not.toContain('777');
    expect(texte).toContain('Opérations (4)');
    // Effet : +300 −40 +10 −5 = +265
    expect(texte).toMatch(/data-test="net">\+265</);
    expect(texte).toContain('Commentaire à la fermeture :</strong> RAS');
    await s.reload();
    expect(texte).toContain(new Intl.NumberFormat('fr-FR').format(s.stock_debut));
    expect(texte).toContain(new Intl.NumberFormat('fr-FR').format(s.stock_fin));
    expect(texte).toContain('data-test="pdf"');

    // Lien « Rapport » dans l'historique
    expect((await g.agent.get('/services-usine/index')).text).toContain(`href="/services-usine/rapport/${s.id}"`);
  });

  test('opérations d’avant l’ouverture et d’après la fermeture exclues ; service sans opération', async () => {
    const g = await connecterWeb('gestionnaire');
    CONFIG.servicesActifs = false;
    expect((await produire(issa.token, { quantite: 111 })).status).toBe(200); // avant l'ouverture
    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: g.user.id });
    await serviceUsine.demanderFin({ id_user: issa.user.id });
    await serviceUsine.confirmer({ id_service: s.id, par: g.user.id });
    await db.StockSachetEntree.update({ createdAt: new Date(Date.now() - 3600 * 1000) }, { where: { quantite: 111 } });
    expect((await produire(issa.token, { quantite: 222 })).status).toBe(200); // après la fermeture (règle arrêtée)
    await db.StockSachetEntree.update({ createdAt: new Date(Date.now() + 3600 * 1000) }, { where: { quantite: 222 } });

    const texte = (await rapportDe(g.agent, s.id)).text;
    expect(texte).toContain('Aucune opération pendant ce service.');
    expect(texte).toContain('Opérations (0)');
  });

  test('droits : usine et caissier refusés ; service introuvable', async () => {
    const g = await connecterWeb('gestionnaire');
    const s = await serviceUsine.ouvrir({ id_user: issa.user.id, par: g.user.id });
    for (const profil of ['usine', 'caissier']) {
      const autre = await connecterWeb(profil);
      expect((await rapportDe(autre.agent, s.id)).status).toBe(302);
    }
    const res = await rapportDe(g.agent, 99999);
    expect((await pageApres(g.agent, res)).text).toContain('Service introuvable.');
  });
});
