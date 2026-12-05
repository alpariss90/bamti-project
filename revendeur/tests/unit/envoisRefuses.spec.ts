// Correction G1, fonctionnalité 3 (téléphone) : ventes / versements refusés par le serveur — marqués « Refusée » avec
// le motif, acceptés plus tard (forcés), rejetés par le gestionnaire (retirés + alerte, argent qui ne compte plus),
// clôture bloquée tant qu'un refus attend, ancien serveur inchangé ; B3 : quantité à virgule refusée à la saisie.
import { beforeEach, describe, expect, test, vi } from 'vitest';

const faux = vi.hoisted(() => ({
  stockage: { clients: [] as any[], ventes: [] as any[], paiements: [] as any[], pending_clients: [] as any[], pending_ventes: [] as any[], pending_paiements: [] as any[] },
  reponse: null as null | ((payload: any) => any),
}));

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
    sync: async (_t: string, payload: any) => (faux.reponse ? faux.reponse(payload) : null),
    restore: async () => { throw new Error('hors ligne'); },
    cloturer: async () => ({ success: true, data: null }),
  },
}));

import { dataStore } from '@/stores/dataStore';
import { alertesStore } from '@/stores/alertesStore';
import { dateDuJour, journeeStore } from '@/stores/journeeStore';

const USER = 7;
const JOUR = dateDuJour();
const CLIENT = { id: 3, uuid: null, nom: 'Boutique', prenom: 'Awa', telephone: null, adresse: null };

const resultats = (payload: any, extra: any = {}) => ({
  success: true, message: 'ok',
  resultats: { clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [], acceptes: { clients: [], ventes: [], paiements: [] }, ...extra },
});

async function vendre(quantite = 60, montant_verse?: number) {
  await dataStore.addVenteOffline({
    userId: USER, client: CLIENT, type_vente: 'usine', quantite, prix_unitaire: 50,
    type_paiement: montant_verse === undefined ? 'total' : 'echellonner', date_vente: JOUR, montant_verse,
  });
  return dataStore.state.ventes[0];
}

beforeEach(async () => {
  localStorage.clear();
  faux.stockage = { clients: [CLIENT], ventes: [], paiements: [], pending_clients: [], pending_ventes: [], pending_paiements: [] };
  faux.reponse = null;
  await dataStore.hydrate();
  alertesStore.hydrate();
});

describe('refus en attente du gestionnaire', () => {
  test('marqué « Refusée » avec le motif, reste sur le téléphone, ne compte pas comme erreur ; forcé ensuite → « Envoyée »', async () => {
    const v = await vendre(60);
    faux.reponse = (payload) => resultats(payload, {
      erreurs: [`Vente du ${JOUR} (60 sachets) : Vente refusée : il ne reste que 40 sachet(s) à vendre sur le chargement.`],
      refuses: [{ uuid: v.uuid, type: 'vente', statut: 'en_attente', motif: 'Vente refusée : il ne reste que 40 sachet(s)', motif_decision: null }],
      acceptes: { clients: [], ventes: [], paiements: payload.paiements.map((p: any) => p.uuid) },
    });
    const r = await dataStore.syncPendingData('jeton');
    expect(r).toMatchObject({ errors: [], refusees: 1 });
    expect(dataStore.state.ventes[0]).toMatchObject({ statut: 'refusee', motif_refus: 'Vente refusée : il ne reste que 40 sachet(s)' });
    expect(dataStore.state.pendingVentes).toHaveLength(1);
    expect(dataStore.getRefuseesCount()).toBe(1);

    faux.reponse = (payload) => resultats(payload, { refuses: [], acceptes: { clients: [], ventes: payload.ventes.map((x: any) => x.uuid), paiements: [] } });
    await dataStore.syncPendingData('jeton');
    expect(dataStore.state.ventes[0]).toMatchObject({ statut: 'envoyee', motif_refus: null });
    expect(dataStore.getRefuseesCount()).toBe(0);
  });

  test('clôture impossible tant qu’un refus attend la décision', async () => {
    const v = await vendre(60);
    faux.reponse = (payload) => resultats(payload, {
      refuses: [{ uuid: v.uuid, type: 'vente', statut: 'en_attente', motif: 'refus', motif_decision: null }],
      acceptes: { clients: [], ventes: [], paiements: payload.paiements.map((p: any) => p.uuid) },
    });
    await expect(journeeStore.cloturer('jeton', { montant: 0, commentaire: 'x' }, () => true)).rejects.toThrow('Clôture impossible : 1 vente(s) ou versement(s) refusé(s)');
  });
});

describe('rejet par le gestionnaire', () => {
  test('vente rejetée : vente et versement retirés, alerte avec l’argent à remettre', async () => {
    const v = await vendre(60, 1000);
    const p = dataStore.state.paiements[0];
    faux.reponse = (payload) => resultats(payload, {
      refuses: [
        { uuid: v.uuid, type: 'vente', statut: 'rejetee', motif: 'refus', motif_decision: 'Vente en double' },
        { uuid: p.uuid, type: 'versement', statut: 'rejetee', motif: 'refus', motif_decision: 'Vente en double' },
      ],
    });
    const r = await dataStore.syncPendingData('jeton');
    expect(dataStore.state.ventes).toEqual([]);
    expect(dataStore.state.paiements).toEqual([]);
    expect(dataStore.getPendingCount()).toBe(0);
    expect(r.rejetes).toHaveLength(1);
    expect(r.rejetes![0]).toMatch(/rejetée par le gestionnaire : Vente en double\. 1.000 F ne comptent plus dans votre argent/);
    expect(alertesStore.nonLues()).toHaveLength(1);
    expect(alertesStore.duJour()).toHaveLength(1);
    alertesStore.marquerLues();
    expect(alertesStore.nonLues()).toHaveLength(0);
  });

  test('versement seul rejeté : retiré, la vente reste', async () => {
    const v = await vendre(60, 1000);
    const p = dataStore.state.paiements[0];
    faux.reponse = (payload) => resultats(payload, {
      acceptes: { clients: [], ventes: [v.uuid], paiements: [] },
      refuses: [{ uuid: p.uuid, type: 'versement', statut: 'rejetee', motif: 'dépasse', motif_decision: 'Déjà payé à la caisse' }],
    });
    const r = await dataStore.syncPendingData('jeton');
    expect(dataStore.state.ventes).toHaveLength(1);
    expect(dataStore.state.paiements).toEqual([]);
    expect(r.rejetes![0]).toContain('Versement de 1');
    expect(r.rejetes![0]).toContain('Déjà payé à la caisse');
  });
});

test('ancien serveur (pas de « refuses ») : les erreurs restent comme avant', async () => {
  await vendre(60);
  faux.reponse = (payload) => resultats(payload, { erreurs: [`Vente du ${JOUR} (60 sachets) : refusée`] });
  const r = await dataStore.syncPendingData('jeton');
  expect(r.errors).toEqual([`Vente du ${JOUR} (60 sachets) : refusée`]);
  expect(dataStore.getRefuseesCount()).toBe(0);
});

test('B3 : une quantité à virgule est refusée dès la saisie', async () => {
  await expect(vendre(2.5)).rejects.toThrow('nombre entier de sachets');
  expect(dataStore.state.ventes).toEqual([]);
});
