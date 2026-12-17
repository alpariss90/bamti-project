// Étape 4, fonctionnalité 1 : le compte des cartes (services/carteComptes.js) — carte client (chargement, retrait,
// solde insuffisant, carte désactivée), carte perdue (transfert dans le relevé), famille (refus sans plafond, plafonds
// jour / semaine / mois, le plus petit reste, exception de l'admin dans les trois périodes en cours, compteurs sur
// toutes les cartes du membre, membre désactivé), périodes (lundi → dimanche, mois), annulation (ligne inverse,
// chargement déjà utilisé, pas deux fois), contrôle des soldes.
const { viderBase, creerUtilisateur, creerClient, db, fermer } = require('../helpers/base');
const comptes = require('../../services/carteComptes');
const cartes = require('../../services/cartes');

const { Carte, CarteMouvement, MembreFamille } = db;

let admin;
let carteClient;
let membre;
let carteFamille;

beforeEach(async () => {
  await viderBase();
  admin = await creerUtilisateur('admin');
  const client = await creerClient({ nom: 'Boutique', prenom: 'Ali' });
  carteClient = (await cartes.cartesAImprimer({ type: 'client', ids: [client.id], idUser: admin.id }))[0].carte;
  membre = await MembreFamille.create({ nom: 'Issa', prenom: 'Awa', actif: true });
  carteFamille = (await cartes.cartesAImprimer({ type: 'famille', ids: [membre.id], idUser: admin.id }))[0].carte;
});

afterAll(fermer);

// Mercredi 25/11/2026 à 10 h à Niamey (09:00 UTC) ; la semaine va du lundi 23 au dimanche 29
const MERCREDI = '2026-11-25T09:00:00Z';
const LUNDI = '2026-11-23T09:00:00Z';
const DIMANCHE_PRECEDENT = '2026-11-22T09:00:00Z';

describe('périodes (heure de Niamey)', () => {
  test('jour, semaine du lundi au dimanche, mois du calendrier', () => {
    expect(comptes.periodes(new Date(MERCREDI))).toEqual({
      jour: { debut: '2026-11-25', fin: '2026-11-25' },
      semaine: { debut: '2026-11-23', fin: '2026-11-29' },
      mois: { debut: '2026-11-01', fin: '2026-11-30' },
    });
    // dimanche 23 h 30 à Niamey = encore la même semaine
    expect(comptes.periodes(new Date('2026-11-29T22:30:00Z')).semaine.debut).toBe('2026-11-23');
    expect(comptes.periodes(new Date('2026-02-11T10:00:00Z')).mois.fin).toBe('2026-02-28');
  });
});

describe('carte client', () => {
  test('chargement puis retrait : relevé et solde tenus ensemble ; solde insuffisant refusé', async () => {
    await comptes.chargerCarte({ id_carte: carteClient.id, quantite: 200, id_vente: 7, id_user: admin.id });
    await comptes.retirerCarte({ id_carte: carteClient.id, quantite: 30, id_bon: 12, id_user: admin.id });
    expect((await carteClient.reload()).solde_sachets).toBe(170);
    expect(await comptes.soldeCalcule(carteClient.id)).toBe(170);
    const lignes = await CarteMouvement.findAll({ where: { id_carte: carteClient.id }, order: [['id', 'ASC']] });
    expect(lignes.map(l => [l.type, l.quantite, l.effet_solde, l.id_vente, l.id_bon])).toEqual([
      ['chargement', 200, 200, 7, null], ['retrait', 30, -30, null, 12],
    ]);
    await expect(comptes.retirerCarte({ id_carte: carteClient.id, quantite: 171 })).rejects.toThrow('n’a que 170');
    await expect(comptes.chargerCarte({ id_carte: carteClient.id, quantite: 0 })).rejects.toThrow('au moins 1');
    await expect(comptes.chargerCarte({ id_carte: carteFamille.id, quantite: 10 })).rejects.toThrow('pas une carte client');
  });

  test('carte perdue : le solde passe sur la nouvelle, avec une ligne sur chaque carte ; l’ancienne refuse tout', async () => {
    await comptes.chargerCarte({ id_carte: carteClient.id, quantite: 120, id_user: admin.id });
    const { ancienne, nouvelle } = await db.sequelize.transaction(t =>
      cartes.remplacerCarte({ type: 'client', id: carteClient.id_client, motif: 'perdue', idUser: admin.id, transaction: t }));
    expect((await ancienne.reload()).solde_sachets).toBe(0);
    expect((await nouvelle.reload()).solde_sachets).toBe(120);
    expect((await CarteMouvement.findOne({ where: { id_carte: ancienne.id, type: 'transfert_sortant' } })).quantite).toBe(120);
    expect((await CarteMouvement.findOne({ where: { id_carte: nouvelle.id, type: 'transfert_entrant' } })).quantite).toBe(120);
    await expect(comptes.retirerCarte({ id_carte: ancienne.id, quantite: 1 })).rejects.toThrow('désactivée');
    expect(await comptes.verifierSoldes()).toEqual([]);
  });
});

describe('carte famille', () => {
  test('sans aucun plafond : refusé', async () => {
    const d = await comptes.disponibleFamille(membre.id);
    expect(d).toMatchObject({ sansPlafond: true, autorise: 0 });
    await expect(comptes.doterFamille({ id_carte: carteFamille.id, quantite: 1 })).rejects.toThrow('Aucune quantité n’a encore été réglée');
  });

  test('trois plafonds en même temps : on prend au plus le plus petit reste', async () => {
    await membre.update({ plafond_jour: 20, plafond_semaine: 100, plafond_mois: 300 });
    // Historique (plusieurs jours de dotations) : écrit directement dans le relevé
    const passe = (quantite, quand) => CarteMouvement.create({ id_carte: carteFamille.id, type: 'dotation', quantite, effet_solde: 0, date_operation: new Date(quand) });
    await passe(80, LUNDI); // cette semaine
    await passe(50, DIMANCHE_PRECEDENT); // la semaine d'avant, même mois
    const d = await comptes.disponibleFamille(membre.id, { quand: new Date(MERCREDI) });
    expect(d.periodes.jour).toMatchObject({ plafond: 20, pris: 0, reste: 20 });
    expect(d.periodes.semaine).toMatchObject({ plafond: 100, pris: 80, reste: 20 });
    expect(d.periodes.mois).toMatchObject({ plafond: 300, pris: 130, reste: 170 });
    expect(d.autorise).toBe(20);

    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 15, quand: MERCREDI });
    await expect(comptes.doterFamille({ id_carte: carteFamille.id, quantite: 6, quand: MERCREDI })).rejects.toThrow('Au plus 5 sachet(s) aujourd’hui');
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 5, quand: MERCREDI });
    await expect(comptes.doterFamille({ id_carte: carteFamille.id, quantite: 1, quand: MERCREDI })).rejects.toThrow('Quantité épuisée aujourd’hui');
  });

  test('un seul plafond réglé (le mois) : les autres périodes ne limitent pas', async () => {
    await membre.update({ plafond_mois: 50 });
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 40, quand: MERCREDI });
    const d = await comptes.disponibleFamille(membre.id, { quand: new Date(MERCREDI) });
    expect(d.periodes.jour.reste).toBeNull();
    expect(d.autorise).toBe(10);
  });

  test('exception de l’admin (motif obligatoire) : compte dans les trois périodes en cours ; débloque le membre', async () => {
    await membre.update({ plafond_jour: 10, plafond_semaine: 30 });
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 10, quand: MERCREDI });
    await expect(comptes.accorderException({ id_membre: membre.id, quantite: 5, motif: '' })).rejects.toThrow('motif');
    await comptes.accorderException({ id_membre: membre.id, quantite: 5, motif: 'mariage', id_user: admin.id, quand: MERCREDI });
    const d = await comptes.disponibleFamille(membre.id, { quand: new Date(MERCREDI) });
    expect(d.periodes.jour).toMatchObject({ exceptions: 5, reste: 5 });
    expect(d.periodes.semaine).toMatchObject({ exceptions: 5, reste: 25 });
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 5, quand: MERCREDI });
  });

  test('carte remplacée : les compteurs du membre continuent sur la nouvelle ; membre désactivé refusé', async () => {
    await membre.update({ plafond_jour: 20 });
    await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 15 });
    const { nouvelle } = await db.sequelize.transaction(t =>
      cartes.remplacerCarte({ type: 'famille', id: membre.id, motif: 'perdue', idUser: admin.id, transaction: t }));
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(5);
    await expect(comptes.doterFamille({ id_carte: nouvelle.id, quantite: 6 })).rejects.toThrow('Au plus 5');
    await membre.update({ actif: false });
    await expect(comptes.doterFamille({ id_carte: nouvelle.id, quantite: 1 })).rejects.toThrow('désactivé');
  });
});

describe('annulation : ligne inverse, rien n’est effacé', () => {
  test('retrait annulé : sachets recrédités ; chargement déjà utilisé : refusé ; pas deux fois ; motif obligatoire', async () => {
    const charge = await comptes.chargerCarte({ id_carte: carteClient.id, quantite: 100 });
    const retrait = await comptes.retirerCarte({ id_carte: carteClient.id, quantite: 40 });
    await expect(comptes.annulerMouvement({ id_mouvement: retrait.id, motif: '' })).rejects.toThrow('motif');
    await comptes.annulerMouvement({ id_mouvement: retrait.id, motif: 'bon annulé', id_user: admin.id });
    expect((await carteClient.reload()).solde_sachets).toBe(100);
    await expect(comptes.annulerMouvement({ id_mouvement: retrait.id, motif: 'encore' })).rejects.toThrow('déjà annulée');

    await comptes.retirerCarte({ id_carte: carteClient.id, quantite: 30 });
    await expect(comptes.annulerMouvement({ id_mouvement: charge.id, motif: 'vente annulée' })).rejects.toThrow('déjà été utilisé en partie');
    expect(await CarteMouvement.count({ where: { id_carte: carteClient.id } })).toBe(4);
    expect(await comptes.verifierSoldes()).toEqual([]);
  });

  test('dotation famille annulée : elle ne compte plus dans les périodes', async () => {
    await membre.update({ plafond_jour: 20 });
    const d = await comptes.doterFamille({ id_carte: carteFamille.id, quantite: 20 });
    await comptes.annulerMouvement({ id_mouvement: d.id, motif: 'erreur de saisie' });
    expect((await comptes.disponibleFamille(membre.id)).autorise).toBe(20);
  });
});

describe('contrôle des soldes', () => {
  test('signale une carte dont le solde ne correspond pas au relevé', async () => {
    await comptes.chargerCarte({ id_carte: carteClient.id, quantite: 50 });
    await Carte.update({ solde_sachets: 999 }, { where: { id: carteClient.id } });
    expect(await comptes.verifierSoldes()).toEqual([{ id: carteClient.id, numero: carteClient.numero, solde: 999, calcule: 50 }]);
  });
});
