// Crédit bloqué pour les redevables, fonctionnalité 2 (2026-12-28) : services/redevables.ts — liste des clients qui
// doivent encore de l'argent (gardée sur le téléphone), décision « peut-on lui vendre à crédit ? », client « Anonyme ».
import { beforeEach, describe, expect, test } from 'vitest';
import type { LocalPaiement, LocalVente } from '@/types/data';
import {
  ID_CLIENT_ANONYME, MESSAGE_ANONYME, MESSAGE_REDEVABLE,
  aUnCreditSurLeTelephone, decisionCredit, enregistrerRedevables, idsRedevables, oublierRedevables,
} from '@/services/redevables';

const vente = (id: number, idClient: number, montant: number, type: 'total' | 'echellonner' = 'echellonner'): LocalVente => ({
  id, uuid: `v${id}`, type_vente: 'livrer', quantite: montant / 350, observation: null, type_paiement: type, montant,
  prix_unitaire: 350, date_vente: '2026-12-28', id_client: idClient, user: 7, createdAt: '', updatedAt: '',
});
const paiement = (idVente: number, montant: number): LocalPaiement => ({
  id: idVente * 100 + montant, uuid: null, montant, date: '2026-12-28', id_vente: idVente, observation: null, createdAt: '', updatedAt: '',
});

beforeEach(() => {
  localStorage.clear();
  oublierRedevables();
});

describe('liste gardée sur le téléphone', () => {
  test('enregistrée, relue après un redémarrage, jamais de montant', () => {
    enregistrerRedevables([12, 45, '87']);
    oublierRedevables(); // comme au redémarrage de l'application
    expect([...idsRedevables()].sort((a, b) => a - b)).toEqual([12, 45, 87]);
    expect(JSON.parse(localStorage.getItem('bamti_clients_redevables') as string).ids).toEqual([12, 45, 87]);
  });

  test('liste absente (ancien serveur) : la précédente est gardée ; liste vide : tout le monde est débloqué', () => {
    enregistrerRedevables([12]);
    enregistrerRedevables(undefined);
    expect(idsRedevables().has(12)).toBe(true);
    enregistrerRedevables([]);
    expect(idsRedevables().size).toBe(0);
  });

  test('mémoire illisible : liste vide, sans erreur', () => {
    localStorage.setItem('bamti_clients_redevables', '{pas du json');
    expect(idsRedevables().size).toBe(0);
  });
});

describe('vente à crédit', () => {
  const base = { ventes: [] as LocalVente[], paiements: [] as LocalPaiement[] };

  test('« Total » est toujours permis, même pour un redevable ou Anonyme', () => {
    enregistrerRedevables([12]);
    expect(decisionCredit({ ...base, idClient: 12, paiement: 'total' }).permis).toBe(true);
    expect(decisionCredit({ ...base, idClient: ID_CLIENT_ANONYME, paiement: 'total' }).permis).toBe(true);
  });

  test('Anonyme : ni « Echelonner » ni « Pas payé »', () => {
    for (const p of ['echellonner', 'rien'] as const) {
      expect(decisionCredit({ ...base, idClient: ID_CLIENT_ANONYME, paiement: p })).toEqual({ permis: false, motif: MESSAGE_ANONYME });
    }
  });

  test('client de la liste du serveur : crédit refusé, message sans montant', () => {
    enregistrerRedevables([12]);
    for (const p of ['echellonner', 'rien'] as const) {
      expect(decisionCredit({ ...base, idClient: 12, paiement: p })).toEqual({ permis: false, motif: MESSAGE_REDEVABLE });
    }
    expect(MESSAGE_REDEVABLE).not.toMatch(/\d/);
    expect(decisionCredit({ ...base, idClient: 13, paiement: 'echellonner' }).permis).toBe(true);
  });

  test('crédit déjà fait sur ce téléphone (même pas envoyé) : le deuxième est refusé, jusqu’au paiement complet', () => {
    const ventes = [vente(-5, 20, 3500)];
    const paiements = [paiement(-5, 1000)];
    expect(aUnCreditSurLeTelephone(20, ventes, paiements)).toBe(true);
    expect(decisionCredit({ idClient: 20, paiement: 'rien', ventes, paiements, redevables: new Set() }).permis).toBe(false);
    paiements.push(paiement(-5, 2500)); // tout payé
    expect(decisionCredit({ idClient: 20, paiement: 'rien', ventes, paiements, redevables: new Set() }).permis).toBe(true);
  });

  test('une vente « Total » sur le téléphone ne crée pas de dette ; un nouveau client est libre', () => {
    const ventes = [vente(-6, 21, 3500, 'total')];
    expect(decisionCredit({ idClient: 21, paiement: 'echellonner', ventes, paiements: [], redevables: new Set() }).permis).toBe(true);
    expect(decisionCredit({ idClient: -999, paiement: 'echellonner', ventes, paiements: [], redevables: new Set([12]) }).permis).toBe(true);
  });
});
