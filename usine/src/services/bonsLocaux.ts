// Copie des bons ouverts sur le téléphone (Étape 2, fonctionnalité 8) : sans réseau, un bon scanné s'affiche
// depuis cette copie, corrigée par les opérations encore sur le téléphone (un retrait hors ligne baisse le reste,
// ce qui bloque un deuxième retrait du même bon). Mise à jour : ouverture de l'application, après chaque envoi,
// toutes les 5 minutes avec le réseau. Route : GET /api/scan/bons-ouverts (usine seule).
import { reactive } from 'vue';

import type { Bon, StatutBon } from './bons';
import { formaterCode } from './code';
import { file, type OperationLocale } from './file';
import { apiRequest } from './http';
import { aLeDroit, session } from './session';

export interface BonOuvert {
  code: string;
  origine_type: string;
  origine_id: number;
  beneficiaire: string | null;
  quantite_due: number;
  quantite_enlevee: number;
  reste: number;
  statut: StatutBon;
  date_bon: string;
  est_revendeur: boolean;
  est_sortie?: boolean;
}

const CLE = 'bamti_usine_bons';

export const copieBons = reactive({ genereLe: '' as string, bons: [] as BonOuvert[] });

// Mêmes libellés que le serveur (scanController)
const ORIGINES: Record<string, string> = {
  vente: 'Vente',
  commande: 'Commande',
  reservation: 'Réservation',
  ticket: 'Ticket',
  carte_famille: 'Carte famille',
  carte_prepaye: 'Carte client prépayé',
  sortie: 'Sortie chauffeur',
  revendeur: 'Chargement revendeur',
};

export const MESSAGE_BON_INCONNU =
  'Pas de réseau, et ce bon n’est pas encore sur le téléphone (créé depuis la dernière mise à jour, ou déjà soldé). ' +
  'Attendez le réseau ou vérifiez sur le web.';

export function chargerCopieBons(): void {
  try {
    const brut = localStorage.getItem(CLE);
    if (brut) Object.assign(copieBons, JSON.parse(brut));
  } catch {
    /* copie illisible : on attendra la prochaine mise à jour */
  }
}

export async function rafraichirBons(): Promise<void> {
  if (!session.token || !aLeDroit('stock.scanner')) return;
  const r = await apiRequest<{ genere_le: string; data: BonOuvert[] }>('/api/scan/bons-ouverts', {
    token: session.token,
  });
  copieBons.genereLe = r.genere_le;
  copieBons.bons = r.data;
  try {
    localStorage.setItem(CLE, JSON.stringify({ genereLe: copieBons.genereLe, bons: copieBons.bons }));
  } catch {
    /* stockage plein */
  }
}

// Statut d'un bon d'après ses quantités
export function statutDe(quantiteDue: number, quantiteEnlevee: number): StatutBon {
  if (quantiteDue - quantiteEnlevee <= 0) return 'solde';
  return quantiteEnlevee > 0 ? 'partiel' : 'ouvert';
}

// Applique un retrait (+) ou un retour (−) sur les quantités d'un bon
export function appliquer<T extends { quantite_due: number; quantite_enlevee: number }>(
  bon: T,
  type: 'enlever' | 'retourner',
  quantite: number,
): T & { reste: number; statut: StatutBon } {
  const enlevee = Math.max(0, bon.quantite_enlevee + (type === 'enlever' ? quantite : -quantite));
  return {
    ...bon,
    quantite_enlevee: enlevee,
    reste: Math.max(0, bon.quantite_due - enlevee),
    statut: statutDe(bon.quantite_due, enlevee),
  };
}

// Bon vu depuis le téléphone : copie + opérations encore sur le téléphone ; null si inconnu
export function bonLocal(
  code: string,
  copie: BonOuvert[] = copieBons.bons,
  operations: OperationLocale[] = file.operations,
): Bon | null {
  const b = copie.find((x) => x.code === code);
  if (!b) return null;
  const ops = operations.filter(
    (o) => o.statut === 'attente' && o.code === code && (o.type === 'enlever' || o.type === 'retourner'),
  );
  let courant = { ...b };
  for (const o of ops) courant = appliquer(courant, o.type as 'enlever' | 'retourner', o.quantite);
  const dernier = ops.filter((o) => o.type === 'enlever').pop();
  return {
    code: b.code,
    code_affiche: formaterCode(b.code),
    origine_type: b.origine_type,
    origine: `${ORIGINES[b.origine_type] || b.origine_type} n° ${b.origine_id}`,
    date_bon: b.date_bon,
    beneficiaire: b.beneficiaire,
    telephone: null,
    quantite_due: courant.quantite_due,
    quantite_enlevee: courant.quantite_enlevee,
    reste: courant.reste,
    statut: courant.statut,
    est_revendeur: b.est_revendeur,
    // Copie faite par une ancienne version (sans est_sortie) : l'origine suffit
    est_sortie: !!b.est_sortie || b.origine_type === 'sortie',
    dernier_retrait: dernier
      ? { date: dernier.date_operation, par: dernier.nom_user, quantite: dernier.quantite }
      : null,
    historique: [],
  };
}
