// Journée du revendeur côté téléphone (stores/journeeStore.ts) : « peut-il vendre et combien ? »,
// versements, mémoire du dernier état (hors ligne), demande sans doublon, clôture (envoi d'abord).
import { beforeEach, describe, expect, test, vi } from 'vitest';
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
import { dateDuJour, decisionVente, encaisseSurLeTelephone, journeeStore, versementPermis, venduSurLeTelephone } from '@/stores/journeeStore';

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
    ['pas de demande', etatCharge({ chargement: null }), /demande/],
    ['demande annulée', etatCharge({ chargement: { statut: 'annulee', quantite_demandee: 1, quantite: null, bonus: 0, motif_annulation: null } }), /demande/],
    ['en attente de validation', etatCharge({ chargement: { statut: 'demandee', quantite_demandee: 1000, quantite: null, bonus: 0, motif_annulation: null } }), /validation/],
    ['validée, pas chargée', etatCharge({ chargement: { statut: 'validee', quantite_demandee: 1000, quantite: 1000, bonus: 40, motif_annulation: null } }), /chargement au magasin/],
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
