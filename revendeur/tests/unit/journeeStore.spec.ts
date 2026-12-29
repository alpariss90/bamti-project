// Journée du revendeur côté téléphone (stores/journeeStore.ts) : « peut-il vendre et combien ? »,
// versements, mémoire du dernier état (hors ligne), demande sans doublon, clôture (envoi d'abord).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { EtatJournee, SyncPayload } from '@/types/data';

const faux = vi.hoisted(() => {
  const vide = () => ({
    clients: [] as any[], ventes: [] as any[], paiements: [] as any[],
    pending_clients: [] as any[], pending_ventes: [] as any[], pending_paiements: [] as any[],
  });
  return {
    stockage: vide(),
    vide,
    appels: [] as string[],
    uuidsDemande: [] as string[],
    reponseSync: null as null | ((payload: any) => any),
    echecDemande: false,
    etatServeur: null as any,
  };
});

const copie = <T>(v: T): T => JSON.parse(JSON.stringify(v));

vi.mock('@/services/localDataStorage', () => {
  const s = () => faux.stockage;
  return {
    localDataStorage: {
      saveClients: async (v: any[]) => { s().clients = copie(v); },
      saveVentes: async (v: any[]) => { s().ventes = copie(v); },
      savePaiements: async (v: any[]) => { s().paiements = copie(v); },
      getClients: async () => copie(s().clients),
      getVentes: async () => copie(s().ventes),
      getPaiements: async () => copie(s().paiements),
      savePendingClients: async (v: any[]) => { s().pending_clients = copie(v); },
      savePendingVentes: async (v: any[]) => { s().pending_ventes = copie(v); },
      savePendingPaiements: async (v: any[]) => { s().pending_paiements = copie(v); },
      getPendingClients: async () => copie(s().pending_clients),
      getPendingVentes: async () => copie(s().pending_ventes),
      getPendingPaiements: async () => copie(s().pending_paiements),
      clearPendingData: async () => { s().pending_clients = []; s().pending_ventes = []; s().pending_paiements = []; },
      clearAllBusinessData: async () => { s().clients = []; s().ventes = []; s().paiements = []; },
    },
  };
});

vi.mock('@/services/mobileDataService', () => ({
  mobileDataService: {
    sync: async (_t: string, payload: SyncPayload) => {
      faux.appels.push('sync');
      if (faux.reponseSync) return faux.reponseSync(payload);
      return {
        success: true, message: 'ok',
        resultats: {
          clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [],
          acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: payload.ventes.map((v) => v.uuid), paiements: payload.paiements.map((p) => p.uuid) },
        },
      };
    },
    restore: async () => { throw new Error('hors ligne'); },
    bootstrap: async () => { throw new Error('hors ligne'); },
    journee: async () => { faux.appels.push('journee'); return { success: true, data: copie(faux.etatServeur) }; },
    demander: async (_t: string, quantite: number, uuid: string) => {
      faux.appels.push('demander');
      faux.uuidsDemande.push(uuid);
      if (faux.echecDemande) throw new Error('Réseau indisponible');
      return { success: true, data: { ...copie(faux.etatServeur), chargement: { statut: 'demandee', quantite_demandee: quantite, quantite: null, bonus: 0, motif_annulation: null } } };
    },
    cloturer: async () => {
      faux.appels.push('cloturer');
      return { success: true, data: { ...copie(faux.etatServeur), journee: { statut: 'cloturee', cloture_par: 'revendeur', date_cloture: 'x' } } };
    },
  },
}));

import { dataStore } from '@/stores/dataStore';
import { authStore } from '@/stores/auth';
import { alertesStore } from '@/stores/alertesStore';
import { idsRedevables, oublierRedevables } from '@/services/redevables';
import { bonusTotal, dateDuJour, decisionDemande, decisionVente, encaisseSurLeTelephone, estCharge, journeeStore, versementPermis, venduSurLeTelephone } from '@/stores/journeeStore';

const USER = 7;
const JOUR = dateDuJour();

// État du serveur : chargé de 1 000 sachets aujourd'hui (40 de bonus)
function etatCharge(extra: Partial<EtatJournee> = {}): EtatJournee {
  return {
    date: JOUR,
    journee: { statut: 'ouverte', cloture_par: null, date_cloture: null },
    chargement: { statut: 'chargee', quantite_demandee: 1000, quantite: 1000, bonus: 40, motif_annulation: null },
    bon: null, charge: 1000, vendu: 0, reste_a_vendre: 1000, ventes_ouvertes: true, encaisse: 0,
    journee_a_cloturer: null, remise: null, argent_chez_moi: false, destinataires: [{ id: 3, nom: 'Gestionnaire', profil: 'gestionnaire' }],
    ...extra,
  };
}

async function vendre(quantite: number) {
  const client = await dataStore.addClientOffline({ nom: 'Issa', prenom: 'Ali' });
  await dataStore.addVenteOffline({
    userId: USER, client, type_vente: 'livrer', quantite, prix_unitaire: 25,
    type_paiement: 'total', date_vente: JOUR, montant_verse: 0,
  });
}

beforeEach(async () => {
  faux.stockage = faux.vide();
  faux.appels = [];
  faux.uuidsDemande = [];
  faux.reponseSync = null;
  faux.echecDemande = false;
  faux.etatServeur = etatCharge();
  localStorage.clear();
  journeeStore.state.etat = null;
  journeeStore.state.majLe = null;
  journeeStore.state.uuidDemande = null;
  await dataStore.hydrate();
});

describe('peut-il vendre, et combien ?', () => {
  test.each([
    ['état inconnu', null, /inconnu/],
    ['état d\'un autre jour', etatCharge({ date: '2026-01-01' }), /inconnu/],
    ['pas de demande', etatCharge({ chargement: null, charge: 0 }), /demande/],
    ['demande annulée', etatCharge({ chargement: { statut: 'annulee', quantite_demandee: 1, quantite: null, bonus: 0, motif_annulation: null }, charge: 0 }), /demande/],
    ['en attente de validation', etatCharge({ chargement: { statut: 'demandee', quantite_demandee: 1000, quantite: null, bonus: 0, motif_annulation: null }, charge: 0 }), /validation/],
    ['validée, pas chargée', etatCharge({ chargement: { statut: 'validee', quantite_demandee: 1000, quantite: 1000, bonus: 40, motif_annulation: null }, charge: 0 }), /chargement au magasin/],
    ['journée clôturée', etatCharge({ journee: { statut: 'cloturee', cloture_par: 'revendeur', date_cloture: 'x' } }), /clôturée/],
  ])('%s : vente bloquée', (_l, etat, motif) => {
    const d = decisionVente(etat as EtatJournee | null, 0, 10, JOUR);
    expect(d.permis).toBe(false);
    expect(d.motif).toMatch(motif);
  });

  test('chargé : reste = chargé − vendu sur le téléphone (le bonus ne compte pas)', () => {
    expect(decisionVente(etatCharge(), 300, undefined, JOUR)).toEqual({ permis: true, reste: 700, motif: null });
    expect(decisionVente(etatCharge(), 300, 700, JOUR).permis).toBe(true);
    const trop = decisionVente(etatCharge(), 300, 701, JOUR);
    expect(trop).toMatchObject({ permis: false, reste: 700 });
    expect(trop.motif).toMatch(/ne reste que 700/);
  });

  test('tout vendu : plus de vente', () => {
    expect(decisionVente(etatCharge(), 1000, undefined, JOUR)).toMatchObject({ permis: false, reste: 0 });
  });

  test('le vendu compte les ventes du jour envoyées ET encore sur le téléphone', async () => {
    await vendre(200);
    await vendre(50);
    expect(venduSurLeTelephone(USER)).toBe(250);
    journeeStore.state.etat = etatCharge();
    expect(journeeStore.decisionVente(USER)).toMatchObject({ permis: true, reste: 750 });
    expect(journeeStore.decisionVente(USER, 751).permis).toBe(false);
  });

  test('versement : refusé seulement si la journée est connue comme clôturée', () => {
    expect(versementPermis(null, JOUR).permis).toBe(true);
    expect(versementPermis(etatCharge(), JOUR).permis).toBe(true);
    expect(versementPermis(etatCharge({ journee: { statut: 'cloturee', cloture_par: 'revendeur', date_cloture: 'x' } }), JOUR).permis).toBe(false);
  });
});

describe('mémoire du dernier état (hors ligne)', () => {
  test('l\'état reçu du serveur est gardé et relu au redémarrage', async () => {
    await journeeStore.rafraichir('jeton');
    journeeStore.state.etat = null;
    journeeStore.hydrate();
    expect(journeeStore.state.etat?.charge).toBe(1000);
    expect(journeeStore.state.majLe).toBeTruthy();
  });

  test('l\'état d\'une journée passée (journée oubliée) ne remplace pas celui du jour', async () => {
    await journeeStore.rafraichir('jeton');
    faux.etatServeur = etatCharge({ date: '2026-01-01', charge: 5 });
    await journeeStore.rafraichir('jeton', '2026-01-01');
    expect(journeeStore.state.etat?.charge).toBe(1000);
  });
});

describe('demande', () => {
  test('réessayée après une coupure : même uuid (pas de doublon) ; nouvelle demande après succès : nouvel uuid', async () => {
    faux.echecDemande = true;
    await expect(journeeStore.demander('jeton', 1000)).rejects.toThrow();
    faux.echecDemande = false;
    await journeeStore.demander('jeton', 1000);
    expect(faux.uuidsDemande[0]).toBe(faux.uuidsDemande[1]);
    expect(journeeStore.state.etat?.chargement?.statut).toBe('demandee');
    await journeeStore.demander('jeton', 500);
    expect(faux.uuidsDemande[2]).not.toBe(faux.uuidsDemande[1]);
  });

  test('quantité invalide : refusée sans appel au serveur', async () => {
    await expect(journeeStore.demander('jeton', 0)).rejects.toThrow(/entier positif/);
    expect(faux.appels).toHaveLength(0);
  });
});

describe('clôture', () => {
  test('sans réseau : refusée', async () => {
    await expect(journeeStore.cloturer('jeton', {}, () => false)).rejects.toThrow(/Connectez-vous/);
    expect(faux.appels).toHaveLength(0);
  });

  test('tout ce qui reste sur le téléphone part d\'abord, puis la clôture', async () => {
    journeeStore.state.etat = etatCharge();
    await vendre(100);
    const etat = await journeeStore.cloturer('jeton', {}, () => true);
    expect(faux.appels).toEqual(['sync', 'cloturer']);
    expect(dataStore.getPendingCount()).toBe(0);
    expect(etat.journee.statut).toBe('cloturee');
    expect(journeeStore.state.etat?.journee.statut).toBe('cloturee');
  });

  test('un envoi refusé arrête la clôture', async () => {
    journeeStore.state.etat = etatCharge();
    await vendre(100);
    faux.reponseSync = (payload: SyncPayload) => ({
      success: true, message: 'ok',
      resultats: {
        clients: 0, ventes: 0, paiements: 0, deja_recus: 0,
        acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: [], paiements: [] },
        erreurs: ['Vente refusée : il ne reste que 0 sachet(s)'],
      },
    });
    await expect(journeeStore.cloturer('jeton', {}, () => true)).rejects.toThrow(/Clôture arrêtée/);
    expect(faux.appels).not.toContain('cloturer');
  });

  test('montant remis inférieur à l\'encaissé (sur le téléphone) sans commentaire : refusé avant tout envoi', async () => {
    journeeStore.state.etat = etatCharge({ encaisse: 0 }); // état du serveur pas à jour : on se fie au téléphone
    await vendre(100); // 100 × 25 = 2 500 F payés en totalité
    await expect(journeeStore.cloturer('jeton', { id_destinataire: 3, montant: 2000 }, () => true)).rejects.toThrow(/expliquez l’écart/);
    expect(faux.appels).toHaveLength(0);
    await journeeStore.cloturer('jeton', { id_destinataire: 3, montant: 2000, commentaire: 'monnaie' }, () => true);
    expect(faux.appels).toContain('cloturer');
  });
});

// Cas réel du 26/11 : vente de 16 payée en totalité (5 600 F), vente de 100 échelonnée (25 000 F à la vente,
// puis 3 000 F envoyé, puis 3 000 F saisi hors ligne). Le téléphone doit dire : vendu 116, encaissé 36 600 F.
describe('vendu et argent encaissé calculés sur le téléphone', () => {
  async function journeeDu26() {
    const client = await dataStore.addClientOffline({ nom: 'Issa', prenom: 'Ali' });
    await dataStore.addVenteOffline({ userId: USER, client, type_vente: 'livrer', quantite: 16, prix_unitaire: 350, type_paiement: 'total', date_vente: JOUR, montant_verse: 0 });
    await dataStore.addVenteOffline({ userId: USER, client, type_vente: 'livrer', quantite: 100, prix_unitaire: 350, type_paiement: 'echellonner', date_vente: JOUR, montant_verse: 25000 });
    const echelonnee = dataStore.state.ventes.find((v) => v.quantite === 100)!;
    await dataStore.addPaiementOffline({ venteId: echelonnee.id, montant: 3000, date: JOUR });
    await dataStore.syncPendingData('jeton'); // en ligne : tout part
    await dataStore.addPaiementOffline({ venteId: echelonnee.id, montant: 3000, date: JOUR }); // hors ligne : reste sur le téléphone
  }

  test('vendu = toutes les ventes du jour (totales et échelonnées)', async () => {
    await journeeDu26();
    expect(venduSurLeTelephone(USER)).toBe(116);
  });

  test('encaissé = tout l\'argent du jour, dont ce qui n\'est pas encore envoyé', async () => {
    await journeeDu26();
    expect(encaisseSurLeTelephone(USER)).toEqual({ total: 36600, nonEnvoye: 3000 });
  });

  test('un versement d\'un autre jour ne compte pas', async () => {
    await journeeDu26();
    const echelonnee = dataStore.state.ventes.find((v) => v.quantite === 100)!;
    await dataStore.addPaiementOffline({ venteId: echelonnee.id, montant: 1000, date: '2026-01-01' });
    expect(encaisseSurLeTelephone(USER).total).toBe(36600);
  });

  test('l\'état du serveur pas encore à jour ne change rien aux chiffres affichés', async () => {
    journeeStore.state.etat = etatCharge({ vendu: 16, encaisse: 5600 });
    await journeeDu26();
    expect(journeeStore.venduDuJour(USER)).toBe(116);
    expect(journeeStore.encaisseDuJour(USER).total).toBe(36600);
    expect(journeeStore.decisionVente(USER)).toMatchObject({ permis: true, reste: 1000 - 116 });
  });
});

// Plusieurs chargements par jour (2026-12-12) : « chargement » = le dernier ; chargé = au moins un chargement fait
describe('plusieurs chargements dans la journée', () => {
  const demandee = { statut: 'demandee' as const, quantite_demandee: 500, quantite: null, bonus: 0, motif_annulation: null };
  const validee = { statut: 'validee' as const, quantite_demandee: 500, quantite: 500, bonus: 20, motif_annulation: null };
  const annulee = { statut: 'annulee' as const, quantite_demandee: 500, quantite: null, bonus: 0, motif_annulation: 'absent' };

  test('chargé, nouvelle demande en attente ou validée : il vend toujours ce qui reste', () => {
    for (const chargement of [demandee, validee, annulee]) {
      expect(decisionVente(etatCharge({ chargement }), 300, 700, JOUR)).toEqual({ permis: true, reste: 700, motif: null });
    }
    const toutVendu = decisionVente(etatCharge({ chargement: demandee }), 1000, undefined, JOUR);
    expect(toutVendu).toMatchObject({ permis: false, reste: 0 });
    expect(toutVendu.motif).toMatch(/Tout votre chargement est vendu\. Votre demande attend la validation/);
    expect(decisionVente(etatCharge(), 1000, undefined, JOUR).motif).toMatch(/faites une nouvelle demande/);
  });

  test('deux chargements faits : chargé = somme envoyée par le serveur, bonus de tous les chargements', () => {
    const etat = etatCharge({ charge: 1500, nb_charges: 2, bonus_total: 60, chargement: { ...validee, statut: 'chargee' } });
    expect(estCharge(etat)).toBe(true);
    expect(bonusTotal(etat)).toBe(60);
    expect(decisionVente(etat, 1000, undefined, JOUR)).toMatchObject({ permis: true, reste: 500 });
    // Ancien serveur (sans bonus_total) : bonus du dernier chargement fait
    expect(bonusTotal(etatCharge())).toBe(40);
    expect(estCharge(etatCharge({ chargement: demandee, charge: 0 }))).toBe(false);
  });

  test('nouvelle demande : permise sans demande en cours, ou quand tout est vendu (réservé compris)', () => {
    expect(decisionDemande(etatCharge({ chargement: null, charge: 0 }), 0, JOUR)).toEqual({ permise: true, motif: null });
    expect(decisionDemande(etatCharge({ chargement: annulee, charge: 0 }), 0, JOUR).permise).toBe(true);
    expect(decisionDemande(etatCharge(), 999, JOUR)).toMatchObject({ permise: false, motif: expect.stringMatching(/Il vous reste 1 sachet/) });
    expect(decisionDemande(etatCharge(), 1000, JOUR).permise).toBe(true);
    expect(decisionDemande(etatCharge(), 900, JOUR, 100).permise).toBe(true); // il ne lui reste que des sachets réservés
    expect(decisionDemande(etatCharge({ chargement: annulee }), 1000, JOUR).permise).toBe(true); // 2e demande annulée
  });

  test.each([
    ['état inconnu', null, /inconnu/],
    ['autre jour', etatCharge({ date: '2026-01-01' }), /inconnu/],
    ['journée clôturée', etatCharge({ journee: { statut: 'cloturee', cloture_par: 'revendeur', date_cloture: 'x' } }), /clôturée/],
    ['journée précédente à clôturer', etatCharge({ chargement: null, charge: 0, journee_a_cloturer: { date: '2026-01-01' } }), /précédente/],
    ['demande en attente', etatCharge({ chargement: demandee }), /en attente de validation/],
    ['demande validée', etatCharge({ chargement: validee }), /charger le bon/],
  ])('nouvelle demande refusée : %s', (_l, etat, motif) => {
    const d = decisionDemande(etat as EtatJournee | null, 1000, JOUR);
    expect(d.permise).toBe(false);
    expect(d.motif).toMatch(motif);
  });

  test('le vendu du téléphone (ventes pas encore envoyées) compte pour le bouton', async () => {
    journeeStore.state.etat = etatCharge();
    await vendre(1000);
    expect(journeeStore.decisionDemande(USER).permise).toBe(true);
  });

  test('nouvelle demande : les ventes du téléphone partent d’abord, puis la demande', async () => {
    journeeStore.state.etat = etatCharge();
    await vendre(1000);
    await journeeStore.demander('jeton', 500);
    expect(faux.appels).toEqual(['sync', 'demander']);
    expect(dataStore.getPendingCount()).toBe(0);
  });

  test('un envoi refusé arrête la demande', async () => {
    journeeStore.state.etat = etatCharge();
    await vendre(1000);
    faux.reponseSync = (payload: SyncPayload) => ({
      success: true, message: 'ok',
      resultats: {
        clients: 0, ventes: 0, paiements: 0, deja_recus: 0,
        acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: [], paiements: [] },
        erreurs: ['Vente refusée : il ne reste que 0 sachet(s)'],
      },
    });
    await expect(journeeStore.demander('jeton', 500)).rejects.toThrow(/Demande arrêtée/);
    expect(faux.appels).not.toContain('demander');
  });
});

// Tablette partagée par plusieurs revendeurs (2026-12-12) : Ali (7) le matin, Awa (8) l'après-midi
describe('tablette partagée par plusieurs revendeurs', () => {
  const AWA = 8;
  const connecter = (id: number) => { authStore.state.user = { id, nom: id === USER ? 'Ali' : 'Awa', login: `r${id}`, profil: 'revendeur' } as any; };

  async function vendrePour(userId: number, quantite: number) {
    const client = await dataStore.addClientOffline({ nom: 'Client', prenom: String(userId) });
    await dataStore.addVenteOffline({
      userId, client, type_vente: 'livrer', quantite, prix_unitaire: 25,
      type_paiement: 'total', date_vente: JOUR, montant_verse: 0,
    });
  }

  beforeEach(() => {
    localStorage.setItem('bamti.revendeur.auth.users', JSON.stringify([{ id: USER, nom: 'Ali', login: 'r7' }, { id: AWA, nom: 'Awa', login: 'r8' }]));
    alertesStore.hydrate(null);
  });
  afterEach(() => { authStore.state.user = null; });

  test('ventes d’Ali pas envoyées : Awa ne peut pas se connecter ; Ali, oui', async () => {
    await vendrePour(USER, 100);
    expect(await dataStore.refusConnexion(AWA)).toMatch(/de Ali ne sont pas encore envoyés.*Ali doit d'abord se connecter avec Internet/);
    expect(await dataStore.refusConnexion(USER)).toBeNull();
  });

  test('un refus d’Ali déjà reçu par le serveur (en attente du gestionnaire) ne bloque pas Awa', async () => {
    await vendrePour(USER, 100);
    faux.stockage.ventes[0].statut = 'refusee'; // état gardé sur la tablette (relu à la connexion)
    faux.stockage.paiements[0].statut = 'refusee';
    expect(await dataStore.refusConnexion(AWA)).toBeNull();
  });

  test('envoi : seulement les ventes du revendeur connecté ; celles d’Ali restent sur la tablette', async () => {
    await vendrePour(USER, 100);
    dataStore.state.ventes[0].statut = 'refusee'; // refus d'Ali en attente du gestionnaire
    connecter(AWA);
    await vendrePour(AWA, 50);
    let envoye: SyncPayload | null = null;
    const normal = faux.reponseSync;
    faux.reponseSync = (payload: SyncPayload) => {
      envoye = payload;
      return {
        success: true, message: 'ok',
        resultats: { clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [],
          acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: payload.ventes.map((v) => v.uuid), paiements: payload.paiements.map((p) => p.uuid) } },
      };
    };
    await dataStore.syncPendingData('jeton-awa', { exclureClientsSansVente: true });
    faux.reponseSync = normal;
    expect(envoye!.ventes.map((v) => v.quantite)).toEqual([50]);
    expect(envoye!.clients).toHaveLength(1);
    expect(dataStore.state.pendingVentes).toHaveLength(1); // la vente d'Ali attend toujours
    // Compteurs d'Awa : rien à envoyer, aucun refus (celui d'Ali ne la concerne pas)
    expect(dataStore.mesEnAttente()).toBe(0);
    expect(dataStore.getRefuseesCount()).toBe(0);
    connecter(USER);
    expect(dataStore.getRefuseesCount()).toBe(1);
  });

  test('clôture d’Awa : seulement son argent, les éléments d’Ali ne la bloquent pas', async () => {
    await vendrePour(USER, 100); // 2 500 F d'Ali sur la tablette
    dataStore.state.ventes[0].statut = 'refusee';
    connecter(AWA);
    journeeStore.state.etat = etatCharge();
    await journeeStore.cloturer('jeton-awa', { id_destinataire: 3, montant: 0 }, () => true);
    expect(faux.appels).toContain('cloturer');
  });

  test('« Ma journée » gardée au nom du revendeur : Awa ne voit jamais celle d’Ali', async () => {
    connecter(USER);
    await journeeStore.rafraichir('jeton-ali');
    connecter(AWA);
    journeeStore.hydrate();
    expect(journeeStore.state.etat).toBeNull();
    expect(journeeStore.decisionVente(AWA).motif).toMatch(/inconnu/);
    connecter(USER);
    journeeStore.hydrate();
    expect(journeeStore.state.etat?.charge).toBe(1000);
  });

  test('alertes : celles d’Ali ne sont pas montrées à Awa', () => {
    connecter(USER);
    alertesStore.ajouter('x1', 'Vente rejetée');
    expect(alertesStore.duJour()).toHaveLength(1);
    connecter(AWA);
    expect(alertesStore.duJour()).toHaveLength(0);
    expect(alertesStore.nonLues()).toHaveLength(0);
  });

  test('se déconnecter avec des ventes pas envoyées : avertissement', async () => {
    connecter(USER);
    expect(dataStore.avertissementDeconnexion()).toBeNull();
    await vendrePour(USER, 10);
    expect(dataStore.avertissementDeconnexion()).toMatch(/2 vente\(s\) ou versement\(s\) ne sont pas encore envoyés/);
  });
});

// Crédit bloqué pour les redevables (F2, 2026-12-28) : la liste arrive avec « Ma journée » et avec chaque envoi
describe('liste des clients redevables', () => {
  test('« Ma journée » la met à jour ; un état sans liste (ancien serveur) garde la précédente', async () => {
    oublierRedevables();
    faux.etatServeur = etatCharge({ clients_redevables: [12, 45] });
    await journeeStore.rafraichir('jeton');
    expect([...idsRedevables()]).toEqual([12, 45]);
    faux.etatServeur = etatCharge();
    await journeeStore.rafraichir('jeton');
    expect([...idsRedevables()]).toEqual([12, 45]);
  });

  test('la réponse d’un envoi la met à jour', async () => {
    oublierRedevables();
    const client = await dataStore.addClientOffline({ nom: 'Issa', prenom: 'Ali' });
    await dataStore.addVenteOffline({ userId: USER, client, type_vente: 'livrer', quantite: 10, prix_unitaire: 350, type_paiement: 'total', date_vente: JOUR, montant_verse: 0 });
    faux.reponseSync = (payload: SyncPayload) => ({
      success: true, message: 'ok', clients_redevables: [77],
      resultats: {
        clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [],
        acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: payload.ventes.map((v) => v.uuid), paiements: payload.paiements.map((p) => p.uuid) },
      },
    });
    await dataStore.syncPendingData('jeton');
    expect([...idsRedevables()]).toEqual([77]);
  });
});
