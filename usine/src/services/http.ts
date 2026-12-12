// Appels au serveur BAMTI (routes /api/scan/…). Messages d'erreur en français ; 401 = session expirée.
export const API_BASE_URL =
  ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '').trim() || 'https://eau.bam-ti.com';

export const MESSAGE_SANS_CONNEXION = 'Impossible de joindre le serveur : vérifiez la connexion Internet.';
export const MESSAGE_DELAI = 'Le serveur ne répond pas : réessayez dans un instant.';
const DELAI_MS = 15000;
// Opérations possibles hors ligne (retrait, retour, production, pertes) : au-delà, elles restent sur le téléphone
export const DELAI_HORS_LIGNE_MS = 5000;

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Appelé à chaque réponse qui porte l'heure du serveur (contrôle de l'horloge de la tablette : horloge.ts)
export interface HeureServeur {
  heure_serveur?: string;
  fuseau_minutes?: number;
}
let surHeureServeur: ((corps: HeureServeur) => void) | null = null;
export function quandHeureServeur(action: ((corps: HeureServeur) => void) | null): void {
  surHeureServeur = action;
}

// Appelé quand le serveur répond 401 (jeton expiré ou invalide) : la session se ferme (voir session.ts)
let surSessionExpiree: (() => void) | null = null;
export function quandSessionExpiree(action: (() => void) | null): void {
  surSessionExpiree = action;
}

// Appelé quand le serveur refuse une opération parce que le service de la personne n'est pas ouvert
// (403, code « SERVICE_FERME » ; services de l'usine, 2026-12-12) : l'état du service est relu (service.ts)
let surServiceFerme: (() => void) | null = null;
export function quandServiceFerme(action: (() => void) | null): void {
  surServiceFerme = action;
}

export interface OptionsRequete {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string;
  delai?: number; // millisecondes (15 s par défaut)
  jetonTiers?: boolean; // jeton d'une autre personne (envoi de ses opérations en attente) : un 401 ne ferme pas la session
}

export async function apiRequest<T>(chemin: string, options: OptionsRequete = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const controle = new AbortController();
  const minuterie = setTimeout(() => controle.abort(), options.delai ?? DELAI_MS);
  let reponse: Response;
  try {
    reponse = await fetch(`${API_BASE_URL}${chemin}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controle.signal,
    });
  } catch (erreur) {
    // Pas de réseau, serveur injoignable (« Failed to fetch »), ou délai dépassé
    throw new ApiError((erreur as Error)?.name === 'AbortError' ? MESSAGE_DELAI : MESSAGE_SANS_CONNEXION, 0);
  } finally {
    clearTimeout(minuterie);
  }

  const contenu = (await reponse.json().catch(() => ({}))) as { message?: string; code?: string } & HeureServeur;
  if (contenu.heure_serveur && surHeureServeur) surHeureServeur(contenu);
  if (!reponse.ok) {
    if (reponse.status === 401 && options.token && !options.jetonTiers && surSessionExpiree) surSessionExpiree();
    if (reponse.status === 403 && contenu.code === 'SERVICE_FERME' && !options.jetonTiers && surServiceFerme) surServiceFerme();
    throw new ApiError(contenu.message || 'Erreur de communication avec le serveur.', reponse.status);
  }
  return contenu as T;
}

// Pas de réseau, serveur injoignable ou trop lent : l'opération peut rester sur le téléphone
export const estHorsLigne = (e: unknown): boolean => e instanceof ApiError && e.status === 0;

// Le téléphone sait qu'il n'a pas de réseau (inutile d'attendre le délai)
export const sansReseau = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

export const messageErreur = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : 'Erreur inattendue.';
