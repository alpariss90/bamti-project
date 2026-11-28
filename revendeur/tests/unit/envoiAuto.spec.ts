// Envoi automatique (services/envoiAuto.ts) : déclencheurs (saisie, retour du réseau, premier plan, 5 minutes),
// conditions (réseau, connexion, file d'attente), un envoi à la fois, client sans vente laissé de côté,
// état affiché dans le menu. Le stockage du téléphone et le serveur sont remplacés par des faux en mémoire.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SyncPayload } from '@/types/data';

const faux = vi.hoisted(() => {
  const vide = () => ({
    clients: [] as any[], ventes: [] as any[], paiements: [] as any[],
    pending_clients: [] as any[], pending_ventes: [] as any[], pending_paiements: [] as any[],
  });
  return {
    stockage: vide(),
    vide,
    envois: [] as any[],
    reponseSync: null as null | ((payload: any) => any),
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

// Faux serveur : /sync accepte tout (sauf réponse personnalisée) ; /restore ne renvoie rien
vi.mock('@/services/mobileDataService', () => ({
  mobileDataService: {
    sync: async (_token: string, payload: SyncPayload) => {
      faux.envois.push(copie(payload));
      if (faux.reponseSync) return faux.reponseSync(payload);
      return {
        success: true,
        message: 'ok',
        resultats: {
          clients: payload.clients.length, ventes: payload.ventes.length, paiements: payload.paiements.length,
          deja_recus: 0,
          acceptes: {
            clients: payload.clients.map((c) => c.uuid),
            ventes: payload.ventes.map((v) => v.uuid),
            paiements: payload.paiements.map((p) => p.uuid),
          },
          erreurs: [],
        },
      };
    },
    restore: async () => { throw new Error('hors ligne'); },
    bootstrap: async () => { throw new Error('hors ligne'); },
    deleteClient: async () => ({ success: true, message: 'ok' }),
  },
}));

import { dataStore } from '@/stores/dataStore';
import {
  creerEnvoiAuto, etatEnvoi, DELAI_APRES_SAISIE_MS, DELAI_RETOUR_RESEAU_MS, INTERVALLE_MS,
} from '@/services/envoiAuto';

const USER = 7;
const AUJOURDHUI = '2026-11-25';

let reseau = true;
let jeton: string | null = 'jeton';
let envoiAuto: ReturnType<typeof creerEnvoiAuto>;

async function clientEtVente(nom = 'Issa') {
  const client = await dataStore.addClientOffline({ nom, prenom: 'Ali' });
  await dataStore.addVenteOffline({
    userId: USER, client, type_vente: 'livrer', quantite: 50, prix_unitaire: 25,
    type_paiement: 'total', date_vente: AUJOURDHUI, montant_verse: 0,
  });
  return client;
}

// Laisse passer le temps (minuteries) et les traitements en attente
const attendre = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  faux.stockage = faux.vide();
  faux.envois = [];
  faux.reponseSync = null;
  reseau = true;
  jeton = 'jeton';
  Object.assign(etatEnvoi, { enCours: false, dernierEnvoi: null, erreur: null, echecsDeSuite: 0 });
  await dataStore.hydrate();
  envoiAuto = creerEnvoiAuto({ getToken: () => jeton, enLigne: () => reseau });
});

afterEach(() => {
  envoiAuto.arreter();
  vi.useRealTimers();
});

describe('déclencheurs', () => {
  test('quelques secondes après une saisie, la file part toute seule', async () => {
    envoiAuto.demarrer();
    await attendre(10);
    await clientEtVente();
    await attendre(DELAI_APRES_SAISIE_MS - 1000);
    expect(faux.envois).toHaveLength(0);
    await attendre(2000);
    expect(faux.envois).toHaveLength(1);
    expect(dataStore.getPendingCount()).toBe(0);
    expect(etatEnvoi.dernierEnvoi).toMatch(/^\d{2}:\d{2}$/);
    expect(etatEnvoi.erreur).toBeNull();
  });

  test('au démarrage, ce qui est resté sur le téléphone part tout de suite', async () => {
    await clientEtVente();
    envoiAuto.demarrer();
    await attendre(10);
    expect(faux.envois).toHaveLength(1);
  });

  test('au retour du réseau', async () => {
    reseau = false;
    envoiAuto.demarrer();
    await clientEtVente();
    await attendre(DELAI_APRES_SAISIE_MS + 100);
    expect(faux.envois).toHaveLength(0);

    reseau = true;
    window.dispatchEvent(new Event('online'));
    await attendre(DELAI_RETOUR_RESEAU_MS + 100);
    expect(faux.envois).toHaveLength(1);
  });

  test('au retour au premier plan', async () => {
    reseau = false;
    envoiAuto.demarrer();
    await clientEtVente();
    await attendre(DELAI_APRES_SAISIE_MS + 100);
    reseau = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await attendre(10);
    expect(faux.envois).toHaveLength(1);
  });

  test('toutes les 5 minutes tant qu\'il reste quelque chose', async () => {
    reseau = false;
    envoiAuto.demarrer();
    await clientEtVente();
    await attendre(DELAI_APRES_SAISIE_MS + 100);
    reseau = true;
    await attendre(INTERVALLE_MS - DELAI_APRES_SAISIE_MS - 1000);
    expect(faux.envois).toHaveLength(0);
    await attendre(2000);
    expect(faux.envois).toHaveLength(1);
    // Plus rien en attente : les minutes suivantes n'envoient rien
    await attendre(INTERVALLE_MS * 2);
    expect(faux.envois).toHaveLength(1);
  });
});

describe('conditions', () => {
  test('sans réseau : rien ne part', async () => {
    reseau = false;
    envoiAuto.demarrer();
    await clientEtVente();
    await attendre(INTERVALLE_MS + DELAI_APRES_SAISIE_MS);
    expect(faux.envois).toHaveLength(0);
    expect(dataStore.getPendingCount()).toBe(3);
  });

  test('sans connexion au serveur (pas de jeton) : rien ne part', async () => {
    jeton = null;
    envoiAuto.demarrer();
    await clientEtVente();
    await attendre(DELAI_APRES_SAISIE_MS + 100);
    expect(faux.envois).toHaveLength(0);
  });

  test('rien en attente : aucun envoi', async () => {
    envoiAuto.demarrer();
    await attendre(INTERVALLE_MS * 2);
    expect(faux.envois).toHaveLength(0);
  });

  test('après arrêt (déconnexion) : plus rien ne part', async () => {
    envoiAuto.demarrer();
    envoiAuto.arreter();
    await clientEtVente();
    await attendre(INTERVALLE_MS + DELAI_APRES_SAISIE_MS);
    expect(faux.envois).toHaveLength(0);
  });
});

describe('client sans vente', () => {
  test('envoi automatique : le client sans vente reste sur le téléphone, le reste part', async () => {
    await clientEtVente('Issa');
    await dataStore.addClientOffline({ nom: 'Hama', prenom: 'Fati' }); // sa vente n'est pas encore saisie
    await envoiAuto.envoyer(); // pas démarré : rien
    envoiAuto.demarrer();
    await attendre(10);
    expect(faux.envois).toHaveLength(1);
    expect(faux.envois[0].clients.map((c: any) => c.nom)).toEqual(['Issa']);
    expect(dataStore.state.pendingClients.map((c) => c.nom)).toEqual(['Hama']);
    expect(etatEnvoi.erreur).toBeNull();
  });

  test('seulement un client sans vente : rien n\'est envoyé, pas d\'erreur', async () => {
    await dataStore.addClientOffline({ nom: 'Hama', prenom: 'Fati' });
    envoiAuto.demarrer();
    await attendre(10);
    expect(faux.envois).toHaveLength(0);
    expect(etatEnvoi.erreur).toBeNull();
  });

  test('bouton « Synchroniser » : bloque et explique, comme avant', async () => {
    await dataStore.addClientOffline({ nom: 'Hama', prenom: 'Fati' });
    await expect(dataStore.syncPendingData('jeton')).rejects.toThrow(/au moins une vente/);
  });
});

describe('un envoi à la fois', () => {
  test('deux envois lancés ensemble : le second attend la fin du premier', async () => {
    let enCours = 0;
    let maximum = 0;
    faux.reponseSync = async (payload: SyncPayload) => {
      enCours += 1;
      maximum = Math.max(maximum, enCours);
      await new Promise((r) => setTimeout(r, 1000));
      enCours -= 1;
      return {
        success: true, message: 'ok',
        resultats: {
          clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [],
          acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: payload.ventes.map((v) => v.uuid), paiements: payload.paiements.map((p) => p.uuid) },
        },
      };
    };
    await clientEtVente();
    const a = dataStore.syncPendingData('jeton', { exclureClientsSansVente: true });
    const b = dataStore.syncPendingData('jeton', { exclureClientsSansVente: true });
    await attendre(3000);
    await Promise.all([a, b]);
    expect(maximum).toBe(1);
    // Le second n'avait plus rien à envoyer
    expect(faux.envois).toHaveLength(1);
  });
});

describe('état affiché dans le menu', () => {
  test('élément refusé par le serveur : il reste dans la file, le motif est affiché', async () => {
    faux.reponseSync = (payload: SyncPayload) => ({
      success: true, message: 'ok',
      resultats: {
        clients: 0, ventes: 0, paiements: 0, deja_recus: 0,
        acceptes: { clients: payload.clients.map((c) => c.uuid), ventes: [], paiements: [] },
        erreurs: ['Vente refusée : journée clôturée'],
      },
    });
    await clientEtVente();
    envoiAuto.demarrer();
    await attendre(10);
    expect(etatEnvoi.erreur).toContain('journée clôturée');
    expect(dataStore.state.pendingVentes).toHaveLength(1);
  });

  test('un échec réseau isolé n\'est pas affiché ; deux de suite, oui ; un succès efface', async () => {
    faux.reponseSync = () => { throw new Error('Réseau indisponible'); };
    await clientEtVente();
    envoiAuto.demarrer();
    await attendre(10);
    expect(etatEnvoi.erreur).toBeNull();
    await attendre(INTERVALLE_MS);
    expect(etatEnvoi.erreur).toBe('Réseau indisponible');

    faux.reponseSync = null;
    await attendre(INTERVALLE_MS);
    expect(etatEnvoi.erreur).toBeNull();
    expect(dataStore.getPendingCount()).toBe(0);
  });
});
