// Étape 4, fonctionnalité 2 : lire une carte à la caisse (/caisse-cartes/lire) — scan converti (lecteur en QWERTY),
// saisie à la main avec espaces, fiche client (solde, dernières opérations), fiche famille (périodes, « Peut prendre »,
// « Bloqué » sans plafond ou épuisé), erreurs (longueur, chiffre de contrôle, inconnue, remplacée, membre désactivé),
// droits (caissier, gestionnaire, admin ; magasinier refusé), lien du menu Caisse.
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');
const cartes = require('../../services/cartes');
const comptes = require('../../services/carteComptes');
const { construireMenu } = require('../../utils/menu');

const { MembreFamille } = db;

let caissier;
let admin;
let carteClient;
let membre;
let carteFamille;

// « 482109375618 » tapé par le lecteur réglé en QWERTY sur un PC AZERTY
const AZERTY = { 1: '&', 2: 'é', 3: '"', 4: "'", 5: '(', 6: '-', 7: 'è', 8: '_', 9: 'ç', 0: 'à' };
const commeLeLecteur = numero => numero.split('').map(c => AZERTY[c]).join('');
const lire = (agent, saisie) => agent.get(`/caisse-cartes/lire?numero=${encodeURIComponent(saisie)}`);

beforeEach(async () => {
  await viderBase();
  caissier = await connecterWeb('caissier');
  admin = await connecterWeb('admin');
  const client = await creerClient({ nom: 'Boutique', prenom: 'Ali', telephone: '96112233' });
  carteClient = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.user.id }))[0].carte;
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true });
  carteFamille = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.user.id }))[0].carte;
});

afterAll(fermer);

describe('carte client', () => {
  test('scan du lecteur (symboles convertis) : nom, téléphone, solde, dernières opérations', async () => {
    await comptes.chargerCarte({ id_carte: carteClient.id, quantite: 200, id_user: admin.user.id });
    await comptes.retirerCarte({ id_carte: carteClient.id, quantite: 30, id_user: caissier.user.id });
    const html = (await lire(caissier.agent, commeLeLecteur(carteClient.numero))).text;
    expect(html).toContain(`data-carte="${carteClient.numero}"`);
    expect(html).toContain('Boutique Ali');
    expect(html).toContain('96112233');
    expect(html).toContain('data-solde="170"');
    expect(html).toContain('Chargement');
    expect(html).toContain('Retrait');
  });

  test('saisie à la main avec espaces', async () => {
    const n = carteClient.numero;
    const html = (await lire(caissier.agent, `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`)).text;
    expect(html).toContain(`data-carte="${n}"`);
  });
});

describe('carte famille', () => {
  test('sans plafond : « Bloqué » avec la raison', async () => {
    const html = (await lire(caissier.agent, carteFamille.numero)).text;
    expect(html).toContain('data-bloque="1"');
    expect(html).toContain('Aucune quantité n’a encore été réglée');
  });

  test('avec plafonds : périodes et « Peut prendre » ; épuisé : bloqué', async () => {
    await membre.update({ plafond_jour: 20, plafond_mois: 300 });
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 15 });
    let html = (await lire(caissier.agent, carteFamille.numero)).text;
    expect(html).toContain('Issa Awa');
    expect(html).toContain('data-autorise="5"');
    expect(html).toContain('id="periodes"');
    expect(html).toContain('pas de plafond'); // la semaine
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 5 });
    html = (await lire(caissier.agent, carteFamille.numero)).text;
    expect(html).toContain('data-bloque="1"');
    expect(html).toContain('Quantité épuisée aujourd’hui');
  });

  test('membre désactivé : message, pas de fiche', async () => {
    await membre.update({ actif: false });
    const html = (await lire(caissier.agent, carteFamille.numero)).text;
    expect(html).toContain('membre de la famille est désactivé');
    expect(html).not.toContain('data-carte=');
  });
});

describe('erreurs', () => {
  test('longueur, chiffre de contrôle, inconnue, remplacée', async () => {
    expect((await lire(caissier.agent, '12345')).text).toContain('a 12 chiffres');
    // le numéro lu (symboles du lecteur convertis) est montré avec l'erreur
    expect((await lire(caissier.agent, commeLeLecteur('12345'))).text).toContain('Numéro lu : <strong data-numero-lu="1">12345</strong>');
    const n = carteClient.numero;
    const fausseCle = n.slice(0, 11) + String((Number(n[11]) + 1) % 10);
    expect((await lire(caissier.agent, fausseCle)).text).toContain('Numéro incorrect');
    // numéro bien formé (chiffre de contrôle de Luhn juste) mais qui n'existe pas
    const base = '12345678901';
    const cle = String((10 - [...base].reverse().reduce((s, c, i) => {
      let x = Number(c);
      if (i % 2 === 0) { x *= 2; if (x > 9) x -= 9; }
      return s + x;
    }, 0) % 10) % 10);
    expect(cartes.numeroValide(base + cle)).toBe(true);
    expect((await lire(caissier.agent, base + cle)).text).toContain('Carte inconnue');
    await db.sequelize.transaction(t =>
      cartes.remplacerCarte({ type: 'client', id: carteClient.id_client, motif: 'perdue', idUser: admin.user.id, transaction: t }));
    const html = (await lire(caissier.agent, n)).text;
    expect(html).toContain('Cette carte a été remplacée');
    expect(html).toContain('(perdue)');
    expect(html).not.toContain('data-carte=');
  });
});

describe('droits et menu', () => {
  test('caissier, gestionnaire, admin : oui ; magasinier : non ; lien dans le menu Caisse', async () => {
    const gestionnaire = await connecterWeb('gestionnaire');
    const magasinier = await connecterWeb('magasinier');
    expect((await lire(gestionnaire.agent, '')).status).toBe(200);
    expect((await lire(admin.agent, '')).status).toBe(200);
    expect((await lire(magasinier.agent, '')).headers.location).toBe('/dashboard/index');
    expect(JSON.stringify(construireMenu({ profil: 'caissier', chemin: '/dashboard/index', compteurs: {} }))).toContain('/caisse-cartes/lire');
  });
});
