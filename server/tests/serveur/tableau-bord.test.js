// Refonte du tableau de bord du patron, fonctionnalités 1 à 6 (2026-12-10) : services/tableauBord.js et la page.
// « Depuis le début » (tout l'historique), « Sur la période » (mois choisi + variation), crédit clients à ce jour,
// détail des cartes (totaux + liste courte) pour la modale ; page et détail réservés au profil visualisation.
const { viderBase, connecterWeb, creerClient, creerUtilisateur, db, fermer } = require('../helpers/base');
const tableauBord = require('../../services/tableauBord');
const { aujourdhui } = require('../../services/rapport/periode');

const STOCK = require('../../config/stock');

const { Vente, Paiement, Depense, TypeDepense, Personnel, Salaire, StockSachetEntree, BonEnlevement, MouvementStock, Inventaire } = db;

// 'AAAA-MM-JJ' décalé de n jours
const decaler = (jour, n) => new Date(Date.UTC(...jour.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0))) + n * 86400000).toISOString().slice(0, 10);

const MARS = { mois: 3, annee: 2025 };
let visu;
let ids = {};

beforeAll(async () => {
  await viderBase();

  const admin = await connecterWeb('admin');
  visu = await connecterWeb('visualisation');
  await creerClient({ nom: 'Anonyme', prenom: '' }); // n° 1 = clients de passage
  const ali = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  ids = { admin: admin.user.id, ali: ali.id };
  const awa = await creerClient({ nom: 'Kiosque', prenom: 'Awa' });
  const anonyme = { id: 1 };

  const vendre = async (client, type_vente, quantite, date, paye) => {
    const v = await Vente.create({
      type_vente, quantite, prix_unitaire: 25, montant: quantite * 25, id_client: client.id,
      type_paiement: 'total', date_vente: date, user: admin.user.id,
    });
    if (paye) await Paiement.create({ id_vente: v.id, montant: paye, date, id_user: admin.user.id });
    return v;
  };
  await vendre(ali, 'usine', 100, '2025-02-10', 2500);  // février : 2 500 F, payé
  await vendre(ali, 'livrer', 200, '2025-03-05', 3000); // mars : 5 000 F, reste 2 000 F
  await vendre(awa, 'usine', 40, '2025-03-20', 1000);   // mars : 1 000 F, payé
  await vendre(anonyme, 'usine', 10, '2025-03-21', 250); // mars : 250 F, payé

  const carburant = await TypeDepense.create({ libelle: 'Carburant' });
  const depense = (montant, date, isValid) => Depense.create({
    id_type_depense: carburant.id, date_depense: date, montant_depense: montant, observation: 'test', isValid, createdBy: 'test',
  });
  await depense(1500, '2025-03-02', true);
  await depense(9999, '2025-03-03', false); // pas validée : jamais comptée

  const agent = await Personnel.create({ nom: 'Issa', prenom: 'Ali', telephone: '90000001', etat: true });
  await Salaire.create({ id_personnel: agent.id, mois: 3, annee: 2025, montant_salaire: 30000, montant_credit: 5000, montant_gratification: 2000 });

  await StockSachetEntree.create({ quantite: 500, date_production: '2025-03-01', observation: 'production' });
  await StockSachetEntree.create({ quantite: 300, date_production: '2025-03-02', observation: 'production' });
  // Restitution de l'ancien système (annulation d'une vente) : pas de la production
  await StockSachetEntree.create({ quantite: 50, date_production: '2025-03-02', observation: 'Restitution suite à annulation de la vente #1' });

  // Vente annulée le 15 mars 2025 (table ventes_annuler, comme exports.annuler)
  await db.sequelize.query(`
    INSERT INTO ventes_annuler (id, type_vente, quantite, observation, type_paiement, montant, prix_unitaire, date_vente, id_client, user, livreur, createdAt, updatedAt)
    VALUES (999, 'usine', 30, 'Erreur de saisie', 'total', 750, 25, '2025-03-14', :client, :user, NULL, '2025-03-15 10:00:00', '2025-03-15 10:00:00')`,
  { replacements: { client: awa.id, user: admin.user.id } });
});

afterAll(fermer);

describe('service', () => {
  test('période : celle de l’URL si valide, sinon le mois en cours (Niamey)', () => {
    expect(tableauBord.periode('3', '2025')).toEqual(MARS);
    const [a, m] = aujourdhui().split('-').map(Number);
    for (const [mois, annee] of [['13', '2025'], ['x', '2025'], [undefined, undefined], ['3', '99']]) {
      expect(tableauBord.periode(mois, annee)).toEqual({ mois: m, annee: a });
    }
    expect(tableauBord.moisPrecedent({ mois: 1, annee: 2025 })).toEqual({ mois: 12, annee: 2024 });
  });

  test('depuis le début : tout l’historique ; dépenses validées seulement ; crédit = reste à payer ; clients sans « Anonyme »', async () => {
    expect(await tableauBord.depuisLeDebut()).toEqual({
      ca: 8750, sachetsVendus: 350, encaisse: 6750, depenses: 1500, salaires: 37000,
      credit: 2000, clientsEnDette: 1, clients: 2,
    });
  });

  test('sur la période : chiffres du mois, comparés au mois précédent ; production sans les restitutions', async () => {
    const r = await tableauBord.surLaPeriode(MARS);
    expect(r.libelle).toBe('Mars 2025');
    expect(r.libellePrecedent).toBe('Février 2025');
    expect(r.cartes.ca).toEqual({ valeur: 6250, precedent: 2500, variation: 150 });
    expect(r.cartes.encaisse).toEqual({ valeur: 4250, precedent: 2500, variation: 70 });
    expect(r.cartes.depenses).toEqual({ valeur: 1500, precedent: 0, variation: null }); // rien en février
    expect(r.cartes.salaires.valeur).toBe(37000);
    expect(r.cartes.sachetsProduits.valeur).toBe(800);
    expect(r.cartes.sachetsVendus).toEqual({ valeur: 250, precedent: 100, variation: 150 });
  });

  test('années du sélecteur (de la première vente à aujourd’hui) et meilleur mois lisible', async () => {
    const annees = await tableauBord.anneesDisponibles();
    expect(annees[0]).toBe(Number(aujourdhui().slice(0, 4)));
    expect(annees[annees.length - 1]).toBe(2025);
    expect(await tableauBord.meilleurMois()).toEqual({ libelle: 'Mars 2025', total: 6250 });
  });

  test('détail du chiffre d’affaires : par type de vente et premiers clients (« Anonyme » = clients de passage)', async () => {
    const d = await tableauBord.detail('ca', MARS);
    expect(d.sousTitre).toBe('Mars 2025');
    expect(d.totaux).toEqual([
      { libelle: 'Livraison (1 ventes)', valeur: 5000, unite: 'F' },
      { libelle: 'Usine (2 ventes)', valeur: 1250, unite: 'F' },
    ]);
    expect(d.liste.lignes).toEqual([['Boutique Ali', 1, 5000], ['Kiosque Awa', 1, 1000], ['Clients de passage (Anonyme)', 1, 250]]);
  });

  test('autres détails : dépenses (non validées montrées à part), production, crédit à ce jour, bloc inconnu', async () => {
    const dep = await tableauBord.detail('depenses', MARS);
    expect(dep.totaux[0].valeur).toBe(1500);
    expect(dep.totaux[1]).toEqual({ libelle: 'Pas encore validées (1), non comptées', valeur: 9999, unite: 'F' });
    expect(dep.liste.lignes).toEqual([['Carburant', 1, 1500]]);

    const prod = await tableauBord.detail('produits', MARS);
    expect(prod.totaux.map(t => t.valeur)).toEqual([800, 2, 400]);
    expect(prod.liste.lignes).toEqual([['01/03/2025', 500], ['02/03/2025', 300]]);

    const credit = await tableauBord.detail('credit', MARS);
    expect(credit.sousTitre).toBe('À ce jour');
    expect(credit.liste.lignes).toEqual([['Boutique Ali', 1, 2000]]);

    expect(await tableauBord.detail('inconnu', MARS)).toBeNull();
    expect(await tableauBord.detail('constructor', MARS)).toBeNull();
  });
});

describe('F2 : résultat, graphiques, tableaux, points d’attention', () => {
  test('résultat du mois = encaissé − dépenses validées − salaires, comparé au mois précédent ; détail du calcul', async () => {
    const r = await tableauBord.surLaPeriode(MARS);
    expect(r.cartes.resultat).toEqual({ valeur: 4250 - 1500 - 37000, precedent: 2500, variation: -1470 });
    const d = await tableauBord.detail('resultat', MARS);
    expect(d.totaux.map(t => t.valeur)).toEqual([4250, 1500, 37000, -34250]);
    expect(d.note).toContain('pas une comptabilité');
  });

  test('graphiques : l’année mois par mois, le mois jour par jour, les répartitions', async () => {
    const g = await tableauBord.graphiques(MARS);
    expect(g.annee).toBe(2025);
    expect(g.parMois.ventes.slice(0, 4)).toEqual([0, 2500, 6250, 0]);
    expect(g.parMois.encaisse.slice(0, 4)).toEqual([0, 2500, 4250, 0]);
    expect(g.parMois.depenses.slice(0, 4)).toEqual([0, 0, 1500, 0]); // la dépense non validée n'y est pas
    expect(g.parJour.labels).toHaveLength(31);
    expect([g.parJour.ventes[4], g.parJour.ventes[19], g.parJour.ventes[20]]).toEqual([5000, 1000, 250]);
    expect(g.parJour.depenses[1]).toBe(1500);
    expect(g.caParType).toEqual({ labels: ['Livraison', 'Usine'], valeurs: [5000, 1250] });
    expect(g.depensesAnnee).toEqual({ labels: ['Carburant'], valeurs: [1500] });
    expect((await tableauBord.graphiques({ mois: 2, annee: 2025 })).parJour.labels).toHaveLength(28);
  });

  test('10 premiers clients de la période : comparés au mois précédent, tendance, dernière vente', async () => {
    expect(await tableauBord.topClients(MARS)).toEqual([
      { client: 'Boutique Ali', courant: 5000, precedent: 2500, tendance: 'hausse', derniere: '05/03/2025' },
      { client: 'Kiosque Awa', courant: 1000, precedent: 0, tendance: 'nouveau', derniere: '20/03/2025' },
      { client: 'Clients de passage (Anonyme)', courant: 250, precedent: 0, tendance: 'nouveau', derniere: '21/03/2025' },
    ]);
    expect(await tableauBord.topClients({ mois: 1, annee: 2025 })).toEqual([]);
  });

  test('dépenses de la période par catégorie, avec leur part', async () => {
    expect(await tableauBord.depensesParCategorie(MARS)).toEqual([{ categorie: 'Carburant', total: 1500, part: 100 }]);
  });

  test('points d’attention : ventes non soldées par ancienneté (à ce jour), ventes annulées de la période', async () => {
    const a = await tableauBord.pointsAttention(MARS);
    expect(a.nonSoldees).toEqual([
      { cle: 'recentes', libelle: 'Moins de 7 jours', nb: 0, reste: 0 },
      { cle: 'moyennes', libelle: '7 à 30 jours', nb: 0, reste: 0 },
      { cle: 'anciennes', libelle: 'Plus de 30 jours', nb: 1, reste: 2000 },
    ]);
    expect(a.annulees).toEqual({ nb: 1, montant: 750 });
    expect((await tableauBord.pointsAttention({ mois: 4, annee: 2025 })).annulees).toEqual({ nb: 0, montant: 0 });

    const ns = await tableauBord.detail('nonSoldees', MARS);
    expect(ns.sousTitre).toBe('À ce jour');
    expect(ns.liste.lignes).toHaveLength(1);
    expect(ns.liste.lignes[0][0]).toBe('Boutique Ali');
    expect(ns.liste.lignes[0][1]).toBe('05/03/2025');
    expect(ns.liste.lignes[0][2]).toBeGreaterThan(30);
    expect(ns.liste.lignes[0][3]).toBe(2000);

    const an = await tableauBord.detail('annulees', MARS);
    expect(an.liste.lignes).toEqual([['Kiosque Awa', '14/03/2025', 750, 'Erreur de saisie']]);
  });
});

describe('F3 : stock d’eau et bons', () => {
  beforeAll(async () => {
    const jour = aujourdhui();
    const mouvement = (type, quantite, date, extra = {}) => MouvementStock.create({
      uuid: require('crypto').randomUUID(), type, quantite, id_user: ids.admin, source: 'web', date_operation: `${date} 10:00:00`, ...extra,
    });
    await mouvement('enlevement', -100, '2025-03-10');
    await mouvement('retour', 20, '2025-03-11');
    await mouvement('perte', -30, '2025-03-12', { motif: 'Mauvaise soudure — trou' });
    const annulee = await mouvement('perte', -10, '2025-03-12', { motif: 'Sachets percés / éclatés' });
    await mouvement('perte', 10, '2025-03-13', { motif: 'Erreur de saisie', id_mouvement_annule: annulee.id }); // annulation de la perte
    await mouvement('ajustement', -5, '2025-03-14');

    const bon = (code, extra) => BonEnlevement.create({ code, origine_type: 'vente', quantite_enlevee: 0, statut: 'ouvert', ...extra });
    await bon('1000000001', { id_client: ids.ali, quantite_due: 50, date_bon: decaler(jour, -2) });
    await bon('1000000002', { origine_type: 'carte_famille', beneficiaire: 'Fatou (famille)', quantite_due: 100, quantite_enlevee: 40, statut: 'partiel', date_bon: decaler(jour, -40) });
    await bon('1000000003', { id_client: ids.ali, quantite_due: 5, date_bon: decaler(jour, 1) }); // date dans le futur : première tranche
    await bon('1000000004', { id_client: ids.ali, quantite_due: 70, quantite_enlevee: 70, statut: 'solde', date_bon: decaler(jour, -50) });
    await bon('1000000005', { id_client: ids.ali, quantite_due: 80, statut: 'annule', date_bon: decaler(jour, -50) });

    await Inventaire.create({ date_inventaire: '2025-03-01', stock_compte: 100, stock_calcule: 110, ecart: -10, id_user: ids.admin });
    await Inventaire.create({ date_inventaire: '2025-03-20', stock_compte: 200, stock_calcule: 205, ecart: -5, id_user: ids.admin });
  });
  afterEach(() => { STOCK.bonsActifs = false; });

  test('nouveau suivi pas en service : le bloc le dit, sans chiffres', async () => {
    STOCK.bonsActifs = false;
    expect(await tableauBord.stockEauEtBons(MARS)).toEqual({ actif: false });
  });

  test('à ce jour : stock physique, engagé, disponible ; bons non soldés par ancienneté ; dernier inventaire ; mouvements du mois', async () => {
    STOCK.bonsActifs = true;
    const r = await tableauBord.stockEauEtBons(MARS);
    // 850 entrées (dont 50 de restitution) − 100 retirés + 20 retours − 30 pertes (la perte annulée s'annule) − 5 ajustement
    expect(r.aCeJour).toEqual({ physique: 735, engage: 115, disponible: 620 });
    expect(r.bons).toEqual({
      nb: 3, reste: 115,
      tranches: [
        { cle: 'recents', libelle: 'Moins de 7 jours', nb: 2, reste: 55 },
        { cle: 'orange', libelle: '7 à 29 jours', nb: 0, reste: 0 },
        { cle: 'rouge', libelle: '30 jours et plus', nb: 1, reste: 60 },
      ],
    });
    expect(r.mouvements).toEqual({ retraits: 100, retours: 20, pertes: 30, ajustements: -5 });
    expect(r.inventaire).toMatchObject({ date: '20/03/2025', compte: 200, calcule: 205, ecart: -5, enRetard: true });
    expect((await tableauBord.stockEauEtBons({ mois: 4, annee: 2025 })).mouvements).toEqual({ retraits: 0, retours: 0, pertes: 0, ajustements: 0 });
  });

  test('détails : stock (calcul + engagé par origine), bons les plus anciens, pertes par motif, derniers inventaires', async () => {
    const stock = await tableauBord.detail('stock', MARS);
    expect(stock.sousTitre).toBe('À ce jour');
    expect(stock.totaux.find(t => t.libelle === '= Stock physique').valeur).toBe(735);
    expect(stock.totaux.find(t => t.libelle === '= Disponible').valeur).toBe(620);
    expect(stock.liste.lignes).toEqual([['Vente', 2, 55], ['Carte famille', 1, 60]].sort((a, b) => b[2] - a[2]));

    const bons = await tableauBord.detail('bons', MARS);
    expect(bons.liste.lignes[0][0]).toBe('Fatou (famille)');
    expect(bons.liste.lignes[0][1]).toBe('Carte famille');
    expect(bons.liste.lignes[0][3]).toBe(40);
    expect(bons.liste.lignes[0][4]).toBe(60);
    expect(bons.liste.lignes).toHaveLength(3);

    const mvt = await tableauBord.detail('mouvements', MARS);
    expect(mvt.sousTitre).toBe('Mars 2025');
    expect(mvt.liste.lignes).toEqual([['Mauvaise soudure', 1, 30], ['Sachets percés / éclatés', 1, 10]]);

    const inv = await tableauBord.detail('inventaires', MARS);
    expect(inv.liste.lignes).toEqual([['20/03/2025', 200, 205, -5], ['01/03/2025', 100, 110, -10]]);
    expect(inv.note).toContain('sans inventaire');
  });

  test('page : le bloc s’affiche quand le suivi est en service', async () => {
    STOCK.bonsActifs = true;
    const html = (await visu.agent.get('/dashboard/index/3/2025')).text;
    expect(html).toContain('Sachets disponibles à la vente');
    expect(html).toContain('data-detail="bons"');
    expect(html).toContain('inventaire en retard');
    STOCK.bonsActifs = false;
    expect((await visu.agent.get('/dashboard/index/3/2025')).text).toContain('pas encore en service');
  });
});

describe('F4 : revendeurs et caisse', () => {
  const MAI = { mois: 5, annee: 2025 };
  // Insertion directe (les tables de la journée du revendeur et de la caisse ont leurs propres tests de règles)
  const q = (sql, replacements = {}) => db.sequelize.query(sql, { replacements });
  const id = async (sql, replacements) => (await q(sql, replacements))[0];
  let revendeur;

  beforeAll(async () => {
    const jour = aujourdhui();
    revendeur = await creerUtilisateur('revendeur', { nom: 'Moussa Revendeur' });
    const caissier = await creerUtilisateur('caissier', { nom: 'Awa Caisse' });

    // Aujourd'hui : journée ouverte, 100 + 10 de bonus chargés, une demande en attente
    const jAuj = await id("INSERT INTO journees_revendeur (id_user, date_journee, statut, createdAt, updatedAt) VALUES (:u, :jour, 'ouverte', NOW(), NOW())", { u: revendeur.id, jour });
    await q("INSERT INTO chargements_revendeur (id_journee, quantite_demandee, quantite, bonus, statut, id_user_demande, createdAt, updatedAt) VALUES (:j, 100, 100, 10, 'chargee', :u, NOW(), NOW())", { j: jAuj, u: revendeur.id });
    await q("INSERT INTO chargements_revendeur (id_journee, quantite_demandee, statut, id_user_demande, createdAt, updatedAt) VALUES (:j, 50, 'demandee', :u, NOW(), NOW())", { j: jAuj, u: revendeur.id });

    // Mai 2025 : une journée terminée (retour du soir avec anomalie non vérifiée), une clôturée sans retour
    const jMai = await id("INSERT INTO journees_revendeur (id_user, date_journee, statut, createdAt, updatedAt) VALUES (:u, '2025-05-05', 'controlee', NOW(), NOW())", { u: revendeur.id });
    await q(`INSERT INTO retours_revendeur (id_journee, charge, bonus_charge, vendu, ramene, bonus_ramene, bonus_correct, dette, anomalie, id_user, createdAt, updatedAt)
             VALUES (:j, 200, 20, 150, 60, 5, 0, 5, 1, :u, NOW(), NOW())`, { j: jMai, u: revendeur.id });
    await q("INSERT INTO journees_revendeur (id_user, date_journee, statut, createdAt, updatedAt) VALUES (:u, '2025-05-06', 'cloturee', NOW(), NOW())", { u: revendeur.id });
    const vente = await Vente.create({ type_vente: 'livrer', quantite: 150, prix_unitaire: 25, montant: 3750, id_client: ids.ali, type_paiement: 'total', date_vente: '2025-05-05', user: revendeur.id });
    await Paiement.create({ id_vente: vente.id, montant: 3000, date: '2025-05-05', id_user: revendeur.id });

    // Ventes du téléphone pas encore validées (deux) et une déjà validée
    // ventes_tmp.id_client pointe vers clients_tmp (clients du téléphone)
    const clientTmp = await id("INSERT INTO clients_tmp (nom, prenom, createdAt, updatedAt) VALUES ('Ali', 'Client', NOW(), NOW())");
    const venteTmp = (montant, date, sync) => q(`INSERT INTO ventes_tmp (type_vente, quantite, type_paiement, montant, prix_unitaire, date_vente, id_client, user, is_sync, createdAt, updatedAt)
      VALUES ('livrer', 1, 'total', :montant, :montant, :date, :client, :u, :sync, NOW(), NOW())`, { montant, date, client: clientTmp, u: revendeur.id, sync });
    await venteTmp(500, '2025-05-10', 0);
    await venteTmp(700, '2025-05-11', 0);
    await venteTmp(900, '2025-05-12', 1);
    await q(`INSERT INTO envois_refuses (uuid, id_revendeur, type, contenu, motif, statut, premier_envoi, dernier_envoi, createdAt, updatedAt)
             VALUES (UUID(), :u, 'vente', '{}', 'Il ne reste que 3 sachets', 'en_attente', NOW(), NOW(), NOW(), NOW())`, { u: revendeur.id });

    // Caisse : le caissier a encaissé 1 000 F aujourd'hui sans clôturer ; hier, 500 F clôturés puis remis (en attente)
    const v2 = await Vente.create({ type_vente: 'usine', quantite: 60, prix_unitaire: 25, montant: 1500, id_client: ids.ali, type_paiement: 'total', date_vente: '2025-05-01', user: ids.admin });
    await Paiement.create({ id_vente: v2.id, montant: 1000, date: jour, id_user: caissier.id });
    await Paiement.create({ id_vente: v2.id, montant: 500, date: decaler(jour, -1), id_user: caissier.id });
    const cj = await id(`INSERT INTO caisse_journees (id_user, date, montant_encaisse, id_detenteur, montant_detenu, createdAt, updatedAt)
                         VALUES (:c, :hier, 500, :c, 500, NOW(), NOW())`, { c: caissier.id, hier: decaler(jour, -1) });
    const remise = await id(`INSERT INTO caisse_remises (id_expediteur, id_destinataire, statut, createdAt, updatedAt)
                             VALUES (:c, :a, 'en_attente', NOW(), NOW())`, { c: caissier.id, a: ids.admin });
    await q(`INSERT INTO caisse_remise_lignes (id_remise, id_journee, montant_attendu, montant_remis, createdAt, updatedAt)
             VALUES (:r, :j, 500, 450, NOW(), NOW())`, { r: remise, j: cj });
    // Mai 2025 : une remise reçue avec 100 F de manque
    const cjMai = await id(`INSERT INTO caisse_journees (id_user, date, montant_encaisse, id_detenteur, montant_detenu, createdAt, updatedAt)
                           VALUES (:c, '2025-05-19', 800, :a, 700, NOW(), NOW())`, { c: caissier.id, a: ids.admin });
    const recue = await id(`INSERT INTO caisse_remises (id_expediteur, id_destinataire, statut, date_reponse, createdAt, updatedAt)
                            VALUES (:c, :a, 'recue', '2025-05-20 10:00:00', NOW(), NOW())`, { c: caissier.id, a: ids.admin });
    await q(`INSERT INTO caisse_remise_lignes (id_remise, id_journee, montant_attendu, montant_remis, commentaire_ecart, createdAt, updatedAt)
             VALUES (:r, :j, 800, 700, 'billet manquant', NOW(), NOW())`, { r: recue, j: cjMai });
  });

  test('revendeurs : aujourd’hui, à traiter, sur la période', async () => {
    const { revendeurs: r } = await tableauBord.revendeursEtCaisse(MAI);
    expect(r.aujourdhui).toEqual({ journeesOuvertes: 1, charges: 110, demandesEnAttente: 1, retoursAFaire: 1 });
    expect(r.aTraiter.ventesAValider).toEqual({ nb: 2, montant: 1200 });
    expect(r.aTraiter.envoisRefuses).toBe(1);
    expect(r.aTraiter.aVerifier).toMatchObject({ retours: 1, total: 1 });
    expect(r.periode).toEqual({ journees: 1, charge: 220, vendu: 150, ramene: 65, dette: 5, ca: 3750, sachetsVendus: 150, encaisse: 3000 });
  });

  test('caisse : à clôturer, remises en attente, écarts de la période', async () => {
    const { caisse } = await tableauBord.revendeursEtCaisse(MAI);
    expect(caisse.aCloturer).toEqual({ nb: 1, montant: 1000 }); // la journée d'hier est clôturée
    expect(caisse.remisesEnAttente).toEqual({ nb: 1, montant: 450 });
    expect(caisse.ecarts).toEqual({ nb: 1, manque: 100 });
    expect((await tableauBord.revendeursEtCaisse({ mois: 6, annee: 2025 })).caisse.ecarts).toEqual({ nb: 0, manque: 0 });
  });

  test('détails : revendeurs du jour, de la période, à traiter ; caisse ; écarts', async () => {
    const jour = await tableauBord.detail('revendeursJour', MAI);
    expect(jour.sousTitre).toBe('À ce jour');
    expect(jour.liste.lignes).toEqual([['Moussa Revendeur', 'Ouverte', 110, 1]]);

    const per = await tableauBord.detail('revendeursPeriode', MAI);
    expect(per.liste.lignes).toEqual([['Moussa Revendeur', 1, 150, 5]]);

    const t = await tableauBord.detail('revendeursATraiter', MAI);
    expect(t.liste.lignes).toEqual([['Moussa Revendeur', 2, 1200, '10/05/2025']]);

    const c = await tableauBord.detail('caisse', MAI);
    expect(c.liste.lignes).toEqual([['Awa Caisse', 'caissier', 1, 1000, aujourdhui().split('-').reverse().join('/')]]);
    expect(c.totaux.map(x => x.libelle)).toContain('Argent clôturé détenu par Awa Caisse (caissier)');

    const e = await tableauBord.detail('ecarts', MAI);
    expect(e.liste.lignes).toEqual([['Awa Caisse', '19/05/2025', 800, 700, 100, 'billet manquant']]);
  });

  test('page : le bloc « Revendeurs et caisse »', async () => {
    const html = (await visu.agent.get('/dashboard/index/5/2025')).text;
    expect(html).toContain('Revendeurs et caisse');
    expect(html).toContain('data-detail="revendeursATraiter"');
    expect(html).toContain('Revendeurs en Mai 2025');
    expect(html).toContain('Caisse en Mai 2025');
  });
});

describe('F5 : commandes, réservations, tournées et cartes', () => {
  const JUIN = { mois: 6, annee: 2025 };
  // Insertion directe (chaque domaine a ses propres tests de règles)
  const q = (sql, replacements = {}) => db.sequelize.query(sql, { replacements });
  const id = async (sql, replacements) => (await q(sql, replacements))[0];

  beforeAll(async () => {
    const jour = aujourdhui();
    const issa = await creerUtilisateur('revendeur', { nom: 'Issa Revendeur' });
    const bintou = await creerClient({ nom: 'Kiosque', prenom: 'Bintou' });

    // Commandes : à ce jour 3 en attente (dont 2 en retard, 1 prise par un revendeur) ; en juin 2025 : livrée, annulée, en attente
    const commande = (quantite, statut, date, prise = null) => q(`INSERT INTO commandes (quantite, statut, date_commande, id_client, id_revendeur_prise, createdAt, updatedAt)
      VALUES (:quantite, :statut, :date, :client, :prise, NOW(), NOW())`, { quantite, statut, date, client: ids.ali, prise });
    await commande(40, 'en attente', `${decaler(jour, -3)} 10:00:00`, issa.id);
    await commande(10, 'en attente', `${jour} 08:00:00`);
    await commande(100, 'livrée', '2025-06-05 09:00:00');
    await commande(20, 'annulée', '2025-06-06 09:00:00');
    await commande(5, 'en attente', '2025-06-07 09:00:00');

    // Réservations : 2 à livrer (1 en retard) ; 1 livrée ; 1 dont la vente a été annulée (ignorée)
    const reservation = (nom, qte, livre, dateLivraison, creee, idVente = null) => q(`INSERT INTO reservations (nom_prenom, prix_unitaire, qte, is_livre, date_livraison, id_vente, user, createdAt, updatedAt)
      VALUES (:nom, 350, :qte, :livre, :dateLivraison, :idVente, :u, :creee, NOW())`, { nom, qte, livre, dateLivraison, creee, idVente, u: ids.admin });
    await reservation('Halima', 30, 0, decaler(jour, -1), '2025-06-10 10:00:00');
    await reservation('Garba', 15, 0, decaler(jour, 2), `${jour} 09:00:00`);
    await reservation('Salou', 50, 1, '2025-06-11', '2025-06-11 10:00:00');
    await reservation('Vente annulée', 70, 0, '2025-06-12', '2025-06-12 10:00:00', 999999);

    // Tournées : 2 rentrées en juin 2025, 2 parties (dont 1 d'hier), 1 préparée, 1 annulée
    const bon = (code, quantite) => BonEnlevement.create({ code, origine_type: 'commande', quantite_due: quantite, quantite_enlevee: 0, statut: 'ouvert', date_bon: '2025-06-05' });
    const [b1, b2, b3] = [await bon('2000000001', 100), await bon('2000000002', 50), await bon('2000000003', 30)];
    const tournee = (code, statut, date, livreur) => id(`INSERT INTO tournees (code, type, date_tournee, livreur, statut, createdAt, updatedAt)
      VALUES (:code, 'commande', :date, :livreur, :statut, NOW(), NOW())`, { code, statut, date, livreur });
    const ligne = (t, b, chargee, ramenee) => q(`INSERT INTO tournee_lignes (id_tournee, id_bon, quantite_prevue, quantite_chargee, quantite_ramenee, createdAt, updatedAt)
      VALUES (:t, :b, :chargee, :chargee, :ramenee, NOW(), NOW())`, { t, b, chargee, ramenee });
    const t1 = await tournee('3000000001', 'rentree', '2025-06-05', 'Ali Harouna');
    await ligne(t1, b1.id, 100, 10);
    await ligne(t1, b2.id, 50, 0);
    const t2 = await tournee('3000000002', 'rentree', '2025-06-07', 'Moussa');
    await ligne(t2, b3.id, 30, 30);
    await tournee('3000000003', 'partie', decaler(jour, -1), 'Ali Harouna');
    await tournee('3000000004', 'partie', jour, 'Moussa');
    await tournee('3000000005', 'preparee', jour, 'Moussa');
    await tournee('3000000006', 'annulee', jour, 'Moussa');

    // Cartes clients : soldes 40 + 25 (+ une carte remplacée à 0) ; juin 2025 : chargé 100 + 25 (20 annulés), retiré 60
    const carte = (numero, type, extra) => id(`INSERT INTO cartes (numero, type, id_client, id_membre, solde_sachets, actif, createdAt, updatedAt)
      VALUES (:numero, :type, :client, :membre, :solde, :actif, NOW(), NOW())`, { numero, type, client: null, membre: null, solde: 0, actif: 1, ...extra });
    const k1 = await carte('100000000001', 'client', { client: ids.ali, solde: 40 });
    await carte('100000000002', 'client', { client: ids.ali, actif: 0 });
    const k3 = await carte('100000000003', 'client', { client: bintou.id, solde: 25 });
    const mvt = (carteId, type, quantite, date, extra = {}) => id(`INSERT INTO carte_mouvements (id_carte, type, quantite, effet_solde, id_bon, id_mouvement_annule, date_operation, createdAt, updatedAt)
      VALUES (:carteId, :type, :quantite, 0, :bon, :annule, :date, NOW(), NOW())`, { carteId, type, quantite, date, bon: null, annule: null, ...extra });
    await mvt(k1, 'chargement', 100, '2025-06-03 10:00:00');
    await mvt(k1, 'retrait', 60, '2025-06-04 10:00:00');
    const annule = await mvt(k1, 'chargement', 20, '2025-06-05 10:00:00');
    await mvt(k1, 'annulation', 20, '2025-06-05 11:00:00', { annule });
    await mvt(k3, 'chargement', 25, '2025-06-08 10:00:00');
    await mvt(k3, 'chargement', 1000, '2025-07-01 10:00:00'); // autre mois

    // Famille : une dotation de 30 (10 remis par l'usine) et une exception de 5 en juin 2025
    const membre = await id("INSERT INTO membres_famille (nom, prenom, actif, createdAt, updatedAt) VALUES ('Hassan', 'Alkali', 1, NOW(), NOW())");
    const k4 = await carte('200000000001', 'famille', { membre });
    const bf = await BonEnlevement.create({ code: '2000000004', origine_type: 'carte_famille', beneficiaire: 'Hassan Alkali', quantite_due: 30, quantite_enlevee: 10, statut: 'partiel', date_bon: '2025-06-09' });
    await mvt(k4, 'dotation', 30, '2025-06-09 10:00:00', { bon: bf.id });
    await mvt(k4, 'exception', 5, '2025-06-09 11:00:00');
  });

  test('commandes et réservations : à ce jour et sur la période', async () => {
    const { commandes: c, reservations: r } = await tableauBord.commandesTourneesCartes(JUIN);
    expect(c.aujourdhui).toEqual({ enAttente: { nb: 3, sachets: 55 }, enRetard: { nb: 2, sachets: 45 }, prisesParRevendeur: 1 });
    expect(c.periode).toEqual({ total: { nb: 3, sachets: 125 }, livrees: { nb: 1, sachets: 100 }, enAttente: { nb: 1, sachets: 5 }, annulees: { nb: 1, sachets: 20 } });
    expect(r.aujourdhui).toEqual({ aLivrer: { nb: 2, sachets: 45 }, enRetard: { nb: 1, sachets: 30 } });
    expect(r.periode).toEqual({ nb: 2, sachets: 80, montant: 28000, livrees: 1 });
  });

  test('tournées, cartes clients et famille', async () => {
    const { tournees: t, cartes: k, famille: f } = await tableauBord.commandesTourneesCartes(JUIN);
    expect(t.aujourdhui).toEqual({ preparees: 1, parties: 2, partiesAvantAujourdhui: 1 });
    expect(t.periode).toEqual({ rentrees: 2, charge: 180, ramene: 40, livre: 140 });
    expect(k.aujourdhui).toEqual({ cartesActives: 2, sachetsDus: 65, clientsAvecSolde: 2, membresActifs: 1 });
    expect(k.periode).toEqual({ charges: 125, retires: 60 });
    expect(f).toMatchObject({ nbBons: 1, donnes: 30, remis: 10, resteARemettre: 20, exceptions: 5, valeur: 30 * 350 });
  });

  test('détails : commandes, réservations, tournées, cartes, famille', async () => {
    const cmd = await tableauBord.detail('commandes', JUIN);
    expect(cmd.sousTitre).toBe('À ce jour');
    expect(cmd.liste.lignes.map(l => l[2])).toEqual([5, 40, 10]); // les plus anciennes d'abord
    expect(cmd.liste.lignes[1][4]).toBe('Issa Revendeur');

    const cmdMois = await tableauBord.detail('commandesPeriode', JUIN);
    expect(cmdMois.sousTitre).toBe('Juin 2025');
    expect(cmdMois.liste.lignes).toEqual([['Boutique Ali', 2, 105]]); // sans la commande annulée

    const resa = await tableauBord.detail('reservations', JUIN);
    expect(resa.liste.lignes.map(l => [l[0], l[2], l[3]])).toEqual([['Halima', 30, 1], ['Garba', 15, 0]]);

    const tour = await tableauBord.detail('tournees', JUIN);
    expect(tour.liste.lignes.map(l => [l[0], l[4]])).toEqual([
      ['3000000003', 'Partie (pas rentrée)'], ['3000000004', 'Partie (pas rentrée)'], ['3000000005', 'Préparée (pas partie)']
    ]);
    expect((await tableauBord.detail('tourneesPeriode', JUIN)).liste.lignes).toEqual([['Ali Harouna', 1, 140], ['Moussa', 1, 0]]);

    expect((await tableauBord.detail('cartes', JUIN)).liste.lignes).toEqual([['Boutique Ali', '100000000001', 40], ['Kiosque Bintou', '100000000003', 25]]);
    expect((await tableauBord.detail('cartesPeriode', JUIN)).liste.lignes).toEqual([['Boutique Ali', 100], ['Kiosque Bintou', 25]]);

    const fam = await tableauBord.detail('famille', JUIN);
    expect(fam.liste.lignes).toEqual([['Hassan Alkali', 30, 10, 20, 5]]);
    expect(fam.note).toContain('350 F');
  });

  test('page : le bloc « Commandes, réservations, tournées et cartes »', async () => {
    const html = (await visu.agent.get('/dashboard/index/6/2025')).text;
    expect(html).toContain('Commandes, réservations, tournées et cartes');
    expect(html).toContain('data-detail="tournees"');
    expect(html).toContain('Tournées en Juin 2025');
    expect(html).toContain('Famille en Juin 2025');
  });
});

describe('F6 : points d’attention en haut de page, impression', () => {
  // Chiffres « calmes » : rien à signaler
  const calme = () => ({
    attention: { nonSoldees: [{ cle: 'recentes', nb: 2, reste: 500 }, { cle: 'anciennes', nb: 0, reste: 0 }] },
    stock: {
      actif: true, aCeJour: { disponible: 10 },
      bons: { tranches: [{ cle: 'rouge', nb: 0, reste: 0 }] },
      inventaire: { enRetard: false, joursDepuis: 1 }
    },
    revendeursCaisse: {
      revendeurs: { aTraiter: { ventesAValider: { nb: 0 }, envoisRefuses: 0, aVerifier: { total: 0 } }, aujourdhui: { retoursAFaire: 0 } },
      caisse: { ecarts: { manque: 0 }, aCloturer: { nb: 0, montant: 0 }, remisesEnAttente: { nb: 0, montant: 0 } }
    },
    commandesTourneesCartes: {
      tournees: { aujourdhui: { partiesAvantAujourdhui: 0 } },
      commandes: { aujourdhui: { enRetard: { nb: 0, sachets: 0 } } },
      reservations: { aujourdhui: { enRetard: { nb: 0 } } }
    },
    libellePeriode: 'Juin 2025'
  });

  test('rien à signaler → liste vide', () => {
    expect(tableauBord.pointsAttentionHaut(calme())).toEqual([]);
  });

  test('chaque point ouvre le détail de son bloc ; les rouges d’abord', () => {
    const d = calme();
    d.stock.aCeJour.disponible = -12;
    d.stock.bons.tranches[0] = { cle: 'rouge', nb: 2, reste: 70 };
    d.stock.inventaire = { enRetard: true, joursDepuis: 9 };
    d.attention.nonSoldees[1] = { cle: 'anciennes', nb: 3, reste: 1500 };
    d.revendeursCaisse.caisse.ecarts.manque = 100;
    d.revendeursCaisse.caisse.aCloturer = { nb: 1, montant: 1000 };
    d.revendeursCaisse.caisse.remisesEnAttente = { nb: 1, montant: 450 };
    d.revendeursCaisse.revendeurs.aTraiter.ventesAValider.nb = 2;
    d.revendeursCaisse.revendeurs.aujourdhui.retoursAFaire = 1;
    d.commandesTourneesCartes.tournees.aujourdhui.partiesAvantAujourdhui = 1;
    d.commandesTourneesCartes.commandes.aujourdhui.enRetard = { nb: 2, sachets: 45 };
    d.commandesTourneesCartes.reservations.aujourdhui.enRetard.nb = 1;

    const points = tableauBord.pointsAttentionHaut(d);
    expect(points.map(x => [x.niveau, x.detail])).toEqual([
      ['rouge', 'stock'], ['rouge', 'ecarts'], ['rouge', 'tournees'],
      ['orange', 'bons'], ['orange', 'inventaires'], ['orange', 'nonSoldees'], ['orange', 'caisse'], ['orange', 'caisse'],
      ['orange', 'revendeursATraiter'], ['orange', 'revendeursJour'], ['orange', 'commandes'], ['orange', 'reservations']
    ]);
    expect(points[0].texte).toContain('12 sachets vendus de plus');
    expect(points[1].texte).toContain('en Juin 2025');
    // chaque point renvoie vers un détail qui existe
    points.forEach(x => expect(tableauBord.BLOCS).toContain(x.detail));
  });

  test('suivi du stock pas en service : pas de point sur le stock ; aucun inventaire → un point', () => {
    const d = calme();
    d.stock = { actif: false };
    expect(tableauBord.pointsAttentionHaut(d)).toEqual([]);
    const e = calme();
    e.stock.inventaire = null;
    expect(tableauBord.pointsAttentionHaut(e).map(x => x.detail)).toEqual(['inventaires']);
  });

  test('page : points d’attention en haut, bouton et mise en page d’impression', async () => {
    STOCK.bonsActifs = false;
    // Une tournée partie hier et pas rentrée : point « À traiter » (supprimée à la fin du test)
    const [idTournee] = await db.sequelize.query(`INSERT INTO tournees (code, type, date_tournee, livreur, statut, createdAt, updatedAt)
      VALUES ('3000000099', 'commande', :hier, 'Test F6', 'partie', NOW(), NOW())`, { replacements: { hier: decaler(aujourdhui(), -1) } });
    const html = (await visu.agent.get('/dashboard/index/6/2025')).text;
    await db.sequelize.query('DELETE FROM tournees WHERE id = :id', { replacements: { id: idTournee } });
    expect(html).toContain('id="pointsHaut"');
    expect(html.indexOf('id="pointsHaut"')).toBeLessThan(html.indexOf('id="depuisLeDebut"'));
    const haut = html.slice(html.indexOf('id="pointsHaut"'), html.indexOf('id="depuisLeDebut"'));
    expect(haut).toContain('data-detail="tournees"'); // la tournée partie hier (F5) : à traiter
    expect(haut).toContain('À traiter');
    expect(html).toContain('Imprimer / PDF');
    expect(html).toContain('@media print');
    expect(html).toContain('Période : <strong>Juin 2025</strong>');
  });
});

describe('page et détail (visualisation)', () => {
  test('la page affiche « Depuis le début » et « Sur la période » du mois choisi', async () => {
    const res = await visu.agent.get('/dashboard/index/3/2025');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Depuis le début');
    expect(res.text).toContain('Sur la période : Mars 2025');
    expect(res.text).toContain('Comparaison avec Février 2025');
    expect(res.text).toContain('data-detail="credit"');
    expect(res.text).toContain('Meilleur mois de vente : <strong>Mars 2025</strong>');
    expect(res.text).not.toContain('Admin BAMTI');
    // F2
    expect(res.text).toContain('data-detail="resultat"');
    expect(res.text).toContain("Points d'attention");
    expect(res.text).toContain('Ventes annulées en Mars 2025');
    expect(res.text).toContain('Jour par jour : Mars 2025');
    expect(res.text).toContain('Kiosque Awa');
    expect(res.text).not.toContain('Math.random');
  });

  test('détail en JSON pour la modale ; bloc inconnu → 404 ; autres profils refusés', async () => {
    const res = await visu.agent.get('/dashboard/detail/ca/3/2025');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.titre).toBe('Chiffre d’affaires');

    expect((await visu.agent.get('/dashboard/detail/inconnu/3/2025')).status).toBe(404);

    const admin = await connecterWeb('admin');
    expect((await admin.agent.get('/dashboard/detail/ca/3/2025')).headers.location).toBe('/');
  });
});
