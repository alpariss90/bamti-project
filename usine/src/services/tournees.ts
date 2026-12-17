// Tournées de livraison (Étape 3, fonctionnalité 6) : feuille imprimée avec un QR ; l'usine charge le matin
// (départ) et saisit ce qui revient le soir (retour). EN LIGNE OBLIGATOIRE (décision du 2026-11-27).
// Routes du serveur : /api/scan/lire/:code, /api/scan/tournees… (server/controllers/scanTourneeController.js).
import { ref } from 'vue';

import { apiRequest, DELAI_HORS_LIGNE_MS } from './http';
import { aLeDroit, session } from './session';

export type StatutTournee = 'preparee' | 'partie' | 'rentree' | 'annulee';

export interface LigneTournee {
  id: number;
  client: string;
  telephone: string | null;
  adresse: string | null;
  reference: string;
  bon: string;
  prevu: number;
  // Bonus clients F5 : sachets offerts chargés en plus ; une commande part en entier (a_charger) ou pas du tout.
  // Absents avec un ancien serveur.
  bonus?: number;
  a_charger?: number;
  tout_ou_rien?: boolean;
  reste: number; // ce qu'on peut encore charger (le client a pu passer à l'usine)
  charge: number | null;
  ramene: number | null;
  livre: number | null;
}

export interface Tournee {
  id: number;
  code: string;
  code_affiche: string;
  type: 'commande' | 'reservation';
  date: string;
  livreur: string;
  immatriculation: string | null;
  statut: StatutTournee;
  depart: { date: string; par: string | null } | null;
  retour: { date: string; par: string | null; commentaire: string | null } | null;
  lignes: LigneTournee[];
  totaux: { lignes: number; prevu: number; charge: number; ramene: number; livre: number; bonus?: number };
}

export interface ResumeTournee {
  code: string;
  code_affiche: string;
  type: 'commande' | 'reservation';
  date: string;
  livreur: string;
  immatriculation: string | null;
  clients: number;
  sachets: number;
  en_retard: boolean;
}

export interface ListeTournees {
  date: string;
  a_charger: ResumeTournee[];
  a_rentrer: ResumeTournee[];
}

interface ReponseOperation {
  deja_enregistre: boolean;
  message: string;
  data: Tournee;
}

// Code scanné : « bon » ou « tournée » (5 s au plus : sans réseau, l'écran du bon prend le relais avec sa copie)
export async function lireCode(code: string): Promise<'bon' | 'tournee'> {
  const r = await apiRequest<{ type: 'bon' | 'tournee' }>(`/api/scan/lire/${encodeURIComponent(code)}`, {
    token: session.token,
    delai: DELAI_HORS_LIGNE_MS,
  });
  return r.type;
}

export async function lireTournee(code: string): Promise<Tournee> {
  const r = await apiRequest<{ data: Tournee }>(`/api/scan/tournees/${encodeURIComponent(code)}`, {
    token: session.token,
  });
  return r.data;
}

export async function depart(code: string, quantites: Record<number, number>, uuid: string): Promise<ReponseOperation> {
  return apiRequest(`/api/scan/tournees/${encodeURIComponent(code)}/depart`, {
    method: 'POST',
    token: session.token,
    body: { uuid, quantites },
  });
}

export async function retour(
  code: string,
  ramenes: Record<number, number>,
  commentaire: string,
  uuid: string,
): Promise<ReponseOperation> {
  return apiRequest(`/api/scan/tournees/${encodeURIComponent(code)}/retour`, {
    method: 'POST',
    token: session.token,
    body: { uuid, ramenes, commentaire },
  });
}

// ── Liste et compteur de l'onglet Livraisons (feuilles à charger et à rentrer, usine seulement) ──
export const compteurTournees = ref(0);

export async function listeTournees(): Promise<ListeTournees> {
  const r = await apiRequest<ListeTournees>('/api/scan/tournees', { token: session.token });
  compteurTournees.value = aLeDroit('stock.scanner') ? r.a_charger.length + r.a_rentrer.length : 0;
  return { date: r.date, a_charger: r.a_charger, a_rentrer: r.a_rentrer };
}

// Sans réseau : on garde le dernier compteur connu
export async function actualiserCompteurTournees(): Promise<void> {
  if (!aLeDroit('stock.scanner')) {
    compteurTournees.value = 0;
    return;
  }
  await listeTournees().catch(() => undefined);
}
