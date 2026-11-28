// Session de l'application : jeton (7 jours), utilisateur, droits. Connexion en ligne obligatoire
// (pas de connexion hors ligne, décision du 2026-11-26) ; la session reste ouverte jusqu'à l'expiration du jeton.
import { reactive } from 'vue';

import { quandSessionExpiree } from './http';

export interface Utilisateur {
  id: number;
  nom: string;
  login: string;
  profil: 'usine' | 'gestionnaire';
}

interface EtatSession {
  token: string;
  user: Utilisateur | null;
  droits: string[];
  expireLe: number; // millisecondes
  message: string; // message à montrer sur l'écran de connexion (ex. session expirée)
}

const CLE = 'bamti_usine_session';
export const MESSAGE_SESSION_EXPIREE = 'Session expirée : reconnectez-vous.';

export const session = reactive<EtatSession>({ token: '', user: null, droits: [], expireLe: 0, message: '' });

// Date d'expiration lue dans le jeton (champ exp du JWT) ; 0 si illisible
export function expirationDuJeton(token: string): number {
  try {
    const partie = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const donnees = JSON.parse(atob(partie)) as { exp?: number };
    return donnees.exp ? donnees.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export const estConnecte = (maintenant = Date.now()): boolean =>
  Boolean(session.token && session.user && session.expireLe > maintenant);
export const aLeDroit = (droit: string): boolean => session.droits.includes(droit);

function enregistrer(): void {
  try {
    localStorage.setItem(
      CLE,
      JSON.stringify({ token: session.token, user: session.user, droits: session.droits, expireLe: session.expireLe }),
    );
  } catch {
    /* stockage indisponible : la session ne durera que le temps de l'ouverture */
  }
}

export function ouvrirSession(token: string, user: Utilisateur, droits: string[]): void {
  Object.assign(session, { token, user, droits, expireLe: expirationDuJeton(token), message: '' });
  enregistrer();
}

export function fermerSession(message = ''): void {
  Object.assign(session, { token: '', user: null, droits: [], expireLe: 0, message });
  try {
    localStorage.removeItem(CLE);
  } catch {
    /* rien */
  }
}

// Au démarrage : reprend la session gardée si le jeton n'a pas expiré
export function chargerSession(maintenant = Date.now()): void {
  try {
    const brut = localStorage.getItem(CLE);
    if (!brut) return;
    const s = JSON.parse(brut) as Partial<EtatSession>;
    if (s.token && s.user && (s.expireLe || 0) > maintenant) {
      Object.assign(session, {
        token: s.token,
        user: s.user,
        droits: s.droits || [],
        expireLe: s.expireLe,
        message: '',
      });
    } else {
      fermerSession(s.token ? MESSAGE_SESSION_EXPIREE : '');
    }
  } catch {
    fermerSession();
  }
}

// Le serveur dit 401 : jeton expiré ou refusé
quandSessionExpiree(() => fermerSession(MESSAGE_SESSION_EXPIREE));
