//const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'http://localhost:3300';
//const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'http://10.98.13.204:3300';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'https://eau.bam-ti.com';

export const MESSAGE_SANS_CONNEXION = 'Impossible de joindre le serveur : vérifiez votre connexion Internet.';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Appelé à chaque réponse qui porte l'heure du serveur (contrôle de l'horloge du téléphone : horloge.ts, 2026-12-12)
export interface HeureServeur {
  heure_serveur?: string;
  fuseau_minutes?: number;
}
let surHeureServeur: ((corps: HeureServeur) => void) | null = null;
export function quandHeureServeur(action: ((corps: HeureServeur) => void) | null): void {
  surHeureServeur = action;
}

interface RequestOptions extends RequestInit {
  token?: string;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');

  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (_erreurReseau) {
    // Pas de réseau, ou serveur injoignable (le navigateur dirait seulement « Failed to fetch »)
    throw new ApiError(MESSAGE_SANS_CONNEXION, 0);
  }

  const payload = await response.json().catch(() => ({}));
  const heure = payload as HeureServeur;
  if (heure.heure_serveur && surHeureServeur) surHeureServeur(heure);
  if (!response.ok) {
    const message = (payload as { message?: string }).message || 'Erreur de communication avec le serveur.';
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

export { API_BASE_URL };
