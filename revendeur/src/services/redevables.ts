// Crédit bloqué pour les redevables (décisions du 2026-12-28, fonctionnalité 2).
// Le serveur envoie, avec « Ma journée » et la réponse de chaque envoi, les NUMÉROS des clients qui doivent encore de
// l'argent à l'entreprise (jamais les montants : information confidentielle du client). La liste est gardée sur le
// téléphone, invisible pour le revendeur, et lue seulement quand il veut vendre à crédit (« Echelonner », « Pas payé ») :
//   - client « Anonyme » : vente « Total » seulement ;
//   - client de la liste, ou client à qui ce téléphone a déjà fait un crédit pas encore payé : pas de crédit.
// La livraison d'une commande n'est pas concernée (elle ne passe pas par ce contrôle).
import type { LocalPaiement, LocalVente } from '@/types/data';

const CLE = 'bamti_clients_redevables';

// Client « Anonyme » : n° 1 sur le serveur (config/constantes.js)
export const ID_CLIENT_ANONYME = 1;

// Moins de 1 F de reste = payé (comme le serveur)
const RESTE_MINIMUM = 1;

export const MESSAGE_ANONYME = 'Client « Anonyme » : la vente doit être payée en totalité (« Total »).';
export const MESSAGE_REDEVABLE =
  'Ce client a de l’argent qu’il n’a pas encore payé à l’entreprise : vous ne pouvez pas lui vendre à crédit. Vente possible seulement en « Total ».';

export type ChoixPaiement = 'total' | 'echellonner' | 'rien';

export interface DecisionCredit {
  permis: boolean;
  motif: string | null;
}

let liste: Set<number> | null = null;

function lire(): Set<number> {
  if (liste) return liste;
  liste = new Set();
  try {
    const brut = localStorage.getItem(CLE);
    if (brut) {
      const { ids } = JSON.parse(brut);
      if (Array.isArray(ids)) liste = new Set(ids.map(Number).filter(Number.isInteger));
    }
  } catch (_e) {
    // Mémoire illisible : liste vide (le contrôle sur les crédits de ce téléphone reste actif)
  }
  return liste;
}

// Nouvelle liste reçue du serveur. Absente (ancien serveur, échec du calcul) : on garde la précédente.
export function enregistrerRedevables(ids: unknown): void {
  if (!Array.isArray(ids)) return;
  liste = new Set(ids.map(Number).filter(Number.isInteger));
  try {
    localStorage.setItem(CLE, JSON.stringify({ ids: [...liste], majLe: new Date().toISOString() }));
  } catch (_e) {
    // Stockage plein : la liste reste en mémoire jusqu'à la fermeture de l'application
  }
}

export function idsRedevables(): Set<number> {
  return lire();
}

// Pour les tests : oublie la liste en mémoire (relue au prochain accès)
export function oublierRedevables(): void {
  liste = null;
}

// Ce téléphone a-t-il déjà fait à ce client un crédit pas encore payé ? (même hors ligne, même pas encore envoyé)
export function aUnCreditSurLeTelephone(idClient: number, ventes: LocalVente[], paiements: LocalPaiement[]): boolean {
  return ventes.some((v) => {
    if (v.id_client !== idClient || v.type_paiement === 'total') return false;
    const paye = paiements.filter((p) => p.id_vente === v.id).reduce((s, p) => s + Number(p.montant || 0), 0);
    return Number(v.montant || 0) - paye >= RESTE_MINIMUM;
  });
}

// Peut-on vendre à ce client avec ce mode de paiement ?
export function decisionCredit(p: {
  idClient: number;
  paiement: ChoixPaiement;
  ventes: LocalVente[];
  paiements: LocalPaiement[];
  redevables?: Set<number>;
}): DecisionCredit {
  if (p.paiement === 'total') return { permis: true, motif: null };
  if (p.idClient === ID_CLIENT_ANONYME) return { permis: false, motif: MESSAGE_ANONYME };
  const redevables = p.redevables ?? idsRedevables();
  if (redevables.has(p.idClient) || aUnCreditSurLeTelephone(p.idClient, p.ventes, p.paiements)) {
    return { permis: false, motif: MESSAGE_REDEVABLE };
  }
  return { permis: true, motif: null };
}
