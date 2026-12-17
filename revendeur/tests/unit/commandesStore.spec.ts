// Commandes livrées par les revendeurs côté téléphone — F4 : liste reçue du serveur, prendre / renoncer, liste gardée
// sur le téléphone par revendeur (hors ligne), réservation déduite du reste à vendre, nombre du menu.
// F5 : livrer (vente liée à la commande, payé tout / une partie / pas payé, même hors ligne, envoi avec id_commande).
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { CommandeRevendeur, EtatJournee } from '@/types/data';

const faux = vi.hoisted(() => ({
  appels: [] as string[],
  reponse: null as any,
  erreur: null as null | string,
  stockage: { clients: [] as any[], ventes: [] as any[], paiements: [] as any[], pending_clients: [] as any[], pending_ventes: [] as any[], pending_paiements: [] as any[] },
  envoi: null as any,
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
    commandes: async () => { faux.appels.push('commandes'); return faux.reponse; },
    prendreCommande: async (_t: string, id: number) => {
      faux.appels.push(`prendre:${id}`);
      if (faux.erreur) throw new Error(faux.erreur);
      return faux.reponse;
    },
    renoncerCommande: async (_t: string, id: number) => { faux.appels.push(`renoncer:${id}`); return faux.reponse; },
    journee: async () => ({ success: true, data: null }),
    sync: async (_t: string, payload: any) => {
      faux.envoi = payload;
      return { success: true, message: 'ok', resultats: { clients: 0, ventes: 0, paiements: 0, deja_recus: 0, erreurs: [],
        acceptes: { clients: [], ventes: payload.ventes.map((v: any) => v.uuid), paiements: payload.paiements.map((p: any) => p.uuid) } } };
    },
    restore: async () => { throw new Error('hors ligne'); },
  },
}));

import { commandesStore } from '@/stores/commandesStore';
import { dataStore } from '@/stores/dataStore';
import { dateDuJour, decisionVente, journeeStore } from '@/stores/journeeStore';

const ALI = 7;
const ISSA = 8;

const commande = (id: number, quantite: number, extra: Partial<CommandeRevendeur> = {}): CommandeRevendeur => ({
  id, client: `Client ${id}`, telephone: '90000000', adresse: null, quantite, prix_unitaire: 350, montant: quantite * 350,
  date_commande: dateDuJour(), en_retard: false, prise_par: null, prise_par_nom: null, date_prise: null, ...extra,
});
const reponse = (mes: CommandeRevendeur[], dispo: CommandeRevendeur[] = [], reste = 900) => ({
  success: true, disponibles: dispo, mes_commandes: mes, reste_a_vendre: reste, reserve: mes.reduce((s, c) => s + c.quantite, 0), peut_prendre: true,
});
const etatCharge = (extra: Partial<EtatJournee> = {}): EtatJournee => ({
  date: dateDuJour(),
  journee: { statut: 'ouverte', cloture_par: null, date_cloture: null },
  chargement: { statut: 'chargee', quantite_demandee: 1000, quantite: 1000, bonus: 40, motif_annulation: null },
  bon: null, charge: 1000, vendu: 0, reste_a_vendre: 1000, ventes_ouvertes: true, encaisse: 0,
  journee_a_cloturer: null, remise: null, argent_chez_moi: false, destinataires: [], ...extra,
});

beforeEach(async () => {
  localStorage.clear();
  faux.stockage = { clients: [{ id: 3, uuid: null, nom: 'Boutique', prenom: 'Awa', telephone: null, adresse: null }], ventes: [], paiements: [], pending_clients: [], pending_ventes: [], pending_paiements: [] };
  faux.envoi = null;
  await dataStore.hydrate();
  faux.appels = [];
  faux.erreur = null;
  faux.reponse = reponse([], [commande(1, 100)]);
  commandesStore.hydrate(ALI);
  journeeStore.state.etat = null;
  journeeStore.state.majLe = null;
});

describe('liste et actions', () => {
  test('rafraîchir : disponibles et mes commandes ; prendre puis renoncer', async () => {
    await commandesStore.rafraichir('jeton', ALI);
    expect(commandesStore.state.disponibles.map((c) => c.id)).toEqual([1]);
    expect(commandesStore.state.peutPrendre).toBe(true);

    faux.reponse = reponse([commande(1, 100, { prise_par: ALI })]);
    await commandesStore.prendre('jeton', ALI, 1);
    expect(faux.appels).toEqual(['commandes', 'prendre:1']);
    expect(commandesStore.state.mesCommandes.map((c) => c.id)).toEqual([1]);
    expect(commandesStore.nombreMesCommandes(ALI)).toBe(1);
    expect(commandesStore.reserveLocale(ALI)).toBe(100);

    faux.reponse = reponse([], [commande(1, 100)]);
    await commandesStore.renoncer('jeton', ALI, 1);
    expect(commandesStore.nombreMesCommandes(ALI)).toBe(0);
    expect(commandesStore.reserveLocale(ALI)).toBe(0);
  });

  test('refus du serveur : le message remonte, la liste ne change pas', async () => {
    await commandesStore.rafraichir('jeton', ALI);
    faux.erreur = 'Cette commande vient d’être prise par Issa Garba.';
    await expect(commandesStore.prendre('jeton', ALI, 1)).rejects.toThrow('vient d’être prise par Issa Garba');
    expect(commandesStore.state.mesCommandes).toEqual([]);
  });
});

describe('hors ligne : liste gardée sur le téléphone, par revendeur', () => {
  test('relue après redémarrage ; un autre revendeur ne voit pas les commandes du premier', async () => {
    faux.reponse = reponse([commande(1, 100, { prise_par: ALI })]);
    await commandesStore.rafraichir('jeton', ALI);
    commandesStore.hydrate(ALI);
    expect(commandesStore.state.mesCommandes.map((c) => c.id)).toEqual([1]);
    expect(commandesStore.state.majLe).not.toBeNull();

    commandesStore.hydrate(ISSA);
    expect(commandesStore.state.mesCommandes).toEqual([]);
    expect(commandesStore.nombreMesCommandes(ISSA)).toBe(0);
    expect(commandesStore.reserveLocale(ISSA)).toBeNull();
  });
});

describe('reste à vendre : la réservation est déduite', () => {
  test('decisionVente : chargé − vendu − réservé, motif qui cite la réservation', () => {
    const JOUR = dateDuJour();
    expect(decisionVente(etatCharge(), 300, undefined, JOUR, 100)).toEqual({ permis: true, reste: 600, motif: null });
    const trop = decisionVente(etatCharge(), 300, 601, JOUR, 100);
    expect(trop).toMatchObject({ permis: false, reste: 600 });
    expect(trop.motif).toBe('Il ne reste que 600 sachet(s) à vendre sur votre chargement (100 réservés pour vos commandes).');
    expect(decisionVente(etatCharge(), 900, undefined, JOUR, 100)).toMatchObject({ permis: false, reste: 0 });
  });

  test('journeeStore : la liste des commandes plus récente que l’état du jour l’emporte, sinon l’état du jour', async () => {
    journeeStore.state.etat = etatCharge({ reserve_commandes: 50 });
    journeeStore.state.majLe = new Date(Date.now() - 60000).toISOString();
    expect(journeeStore.reserveCommandes(ALI)).toBe(50); // aucune liste de commandes reçue : l'état du jour
    faux.reponse = reponse([commande(1, 100, { prise_par: ALI })]);
    await commandesStore.rafraichir('jeton', ALI);
    expect(journeeStore.reserveCommandes(ALI)).toBe(100);
    expect(journeeStore.decisionVente(ALI)).toMatchObject({ reste: 900 });
    journeeStore.state.majLe = new Date(Date.now() + 60000).toISOString(); // état du jour plus récent
    expect(journeeStore.reserveCommandes(ALI)).toBe(50);
  });
});

// ── Fonctionnalité 5 : livrer ───────────────────────────────────────────────────────────────────────────
describe('livrer', () => {
  const prise = (quantite = 100) => commande(1, quantite, { id_client: 3, client: 'Boutique Awa', prise_par: ALI });
  async function avecMaCommande(quantite = 100) {
    faux.reponse = reponse([prise(quantite)]);
    await commandesStore.rafraichir('jeton', ALI);
    journeeStore.state.etat = etatCharge();
    journeeStore.state.majLe = new Date(Date.now() - 60000).toISOString();
  }

  test('payé tout : vente « livrer » liée à la commande, versement du total, commande sortie de « Mes commandes »', async () => {
    await avecMaCommande();
    expect(journeeStore.decisionVente(ALI)).toMatchObject({ reste: 900 });
    const vente = await commandesStore.livrer(ALI, prise(), { mode: 'tout' }, journeeStore.state.etat);
    expect(vente).toMatchObject({ id_commande: 1, type_vente: 'livrer', quantite: 100, prix_unitaire: 350, montant: 35000, type_paiement: 'total', id_client: 3 });
    expect(vente.observation).toBe('Livraison de la commande n° 1');
    expect(dataStore.state.paiements.map((p) => p.montant)).toEqual([35000]);
    expect(dataStore.state.pendingVentes[0].id_commande).toBe(1);
    expect(commandesStore.state.mesCommandes).toEqual([]);
    expect(commandesStore.livreesAujourdhui()).toBe(1);
    // La réservation est devenue une vente : le reste à vendre ne bouge pas
    expect(journeeStore.reserveCommandes(ALI)).toBe(0);
    expect(journeeStore.decisionVente(ALI)).toMatchObject({ reste: 900 });
    // L'envoi au serveur porte le numéro de la commande
    await dataStore.syncPendingData('jeton');
    expect(faux.envoi.ventes[0]).toMatchObject({ id_commande: 1, id_client: 3, type_vente: 'livrer' });
  });

  test('pas payé : échelonnée sans versement ; payé une partie : versement du montant ; montant invalide refusé', async () => {
    await avecMaCommande();
    await expect(commandesStore.livrer(ALI, prise(), { mode: 'partie', montant: 35000 }, journeeStore.state.etat)).rejects.toThrow('moins que 35');
    await expect(commandesStore.livrer(ALI, prise(), { mode: 'partie', montant: 0 }, journeeStore.state.etat)).rejects.toThrow('montant reçu');
    const v = await commandesStore.livrer(ALI, prise(), { mode: 'rien' }, journeeStore.state.etat);
    expect(v.type_paiement).toBe('echellonner');
    expect(dataStore.state.paiements).toEqual([]);

    faux.reponse = reponse([commande(2, 50, { id_client: 3, prise_par: ALI })]);
    await commandesStore.rafraichir('jeton', ALI);
    await commandesStore.livrer(ALI, commande(2, 50, { id_client: 3 }), { mode: 'partie', montant: 5000 }, journeeStore.state.etat);
    expect(dataStore.state.paiements.map((p) => p.montant)).toEqual([5000]);
  });

  test('refusée : journée clôturée, pas chargé, commande qui n’est plus à moi ; la liste du serveur ne la fait pas revenir', async () => {
    await avecMaCommande();
    const close = etatCharge({ journee: { statut: 'cloturee', cloture_par: 'revendeur', date_cloture: 'x' } });
    await expect(commandesStore.livrer(ALI, prise(), { mode: 'tout' }, close)).rejects.toThrow('Journée clôturée');
    const validee = etatCharge({ chargement: { statut: 'validee', quantite_demandee: 1, quantite: 1, bonus: 0, motif_annulation: null }, charge: 0 });
    await expect(commandesStore.livrer(ALI, prise(), { mode: 'tout' }, validee)).rejects.toThrow('pas chargé');
    await expect(commandesStore.livrer(ALI, commande(9, 10, { id_client: 3 }), { mode: 'tout' }, journeeStore.state.etat)).rejects.toThrow('plus dans « Mes commandes »');
    expect(dataStore.state.ventes).toEqual([]);

    await commandesStore.livrer(ALI, prise(), { mode: 'tout' }, journeeStore.state.etat);
    faux.reponse = reponse([prise()]); // le serveur n'a pas encore reçu la livraison
    await commandesStore.rafraichir('jeton', ALI);
    expect(commandesStore.state.mesCommandes).toEqual([]);
  });
});
