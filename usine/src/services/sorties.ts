// Sorties chauffeur (fonctionnalité 5) : liste (à charger aujourd'hui, en ville), lecture d'une sortie par le
// numéro de son bon, chargement en totalité, retour (sachets ramenés).
// EN LIGNE OBLIGATOIRE : le bureau répartit ensuite les ventes d'après ces chiffres.
// Routes du serveur : /api/scan/sorties/… (server/controllers/scanSortieController.js).
import { ref } from 'vue';

import { apiRequest } from './http';
import { aLeDroit, session } from './session';

export type StatutSortie = 'autorisee' | 'chargee' | 'rentree' | 'repartie' | 'annulee';

export interface Sortie {
  id: number;
  code: string | null;
  code_affiche: string | null;
  date_sortie: string;
  chauffeur: string;
  immatriculation: string;
  quantite: number;
  statut: StatutSortie;
  statut_libelle: string;
  ramene: number | null;
  consomme: number | null;
  a_charger: boolean;
  retour_a_faire: boolean;
  raison: string | null;
}

export interface ListeSorties {
  date: string;
  a_charger: Sortie[];
  en_ville: Sortie[];
}

export interface ReponseSortie {
  message: string;
  data: Sortie;
}

export async function listeSorties(): Promise<ListeSorties> {
  const r = await apiRequest<ListeSorties>('/api/scan/sorties', { token: session.token });
  compteurSorties.value = nombreAFaire(r, session.droits);
  return { date: r.date, a_charger: r.a_charger, en_ville: r.en_ville };
}

export async function lireSortie(code: string): Promise<Sortie> {
  const r = await apiRequest<{ data: Sortie }>(`/api/scan/sorties/${encodeURIComponent(code)}`, {
    token: session.token,
  });
  return r.data;
}

export async function chargerSortie(code: string, uuid: string): Promise<ReponseSortie> {
  return apiRequest('/api/scan/sorties/charger', { method: 'POST', token: session.token, body: { code, uuid } });
}

export async function retourSortie(
  code: string,
  ramene: number,
  commentaire: string,
  uuid: string,
): Promise<ReponseSortie> {
  return apiRequest('/api/scan/sorties/retour', {
    method: 'POST',
    token: session.token,
    body: { code, ramene, commentaire, uuid },
  });
}

// Sachets ramenés saisis : entier de 0 au chargé ; renvoie le message d'erreur ou null
export function erreurRamene(valeur: unknown, charge: number): string | null {
  const texte = String(valeur ?? '').trim();
  const n = Number(texte);
  if (!texte || !Number.isInteger(n) || n < 0) return 'Tapez le nombre de sachets ramenés (0 s’il n’en ramène aucun).';
  if (n > charge) return `Le chauffeur a chargé ${charge} sachet(s) : il ne peut pas en ramener ${n}.`;
  return null;
}

// ── Compteur (s'ajoute à celui de l'onglet Livraisons) : à charger + en ville, pour l'usine seulement ──
export const compteurSorties = ref(0);

export function nombreAFaire(liste: Pick<ListeSorties, 'a_charger' | 'en_ville'>, droits: string[]): number {
  return (
    (droits.includes('sorties.charger') ? liste.a_charger.length : 0) +
    (droits.includes('sorties.retour') ? liste.en_ville.length : 0)
  );
}

// Sans réseau : on garde le dernier compteur connu
export async function actualiserCompteurSorties(): Promise<void> {
  if (!aLeDroit('sorties.charger') && !aLeDroit('sorties.retour')) {
    compteurSorties.value = 0;
    return;
  }
  await listeSorties().catch(() => undefined);
}
