// Opérations gardées sur le téléphone (Étape 2, fonctionnalité 8) : retraits, retours, production, pertes faits
// sans réseau (ou serveur trop lent). Chaque opération garde son uuid (jamais comptée deux fois) et le nom de la
// personne qui l'a faite. L'envoi se fait au nom de cette personne, même si elle s'est déconnectée entre-temps :
// la tablette garde son jeton UNIQUEMENT pour envoyer ce qu'elle a déjà saisi (décision du 2026-11-26).
// Si son jeton a expiré (7 jours), ses opérations attendent sa prochaine connexion.
import { reactive } from 'vue';

import { ApiError, apiRequest, sansReseau } from './http';
import { session } from './session';

export type TypeOperationLocale = 'enlever' | 'retourner' | 'production' | 'perte';

export interface OperationLocale {
  uuid: string;
  type: TypeOperationLocale;
  id_user: number;
  nom_user: string;
  quantite: number;
  date_operation: string;
  statut: 'attente' | 'refusee';
  message?: string; // raison du refus par le serveur
  // bons
  code?: string;
  code_affiche?: string;
  beneficiaire?: string | null;
  motif?: string | null; // retour ou perte
  // production
  date_production?: string;
  observation?: string;
}

interface Jeton {
  token: string;
  expireLe: number;
  nom: string;
}

const CLE_FILE = 'bamti_usine_file';
const CLE_JETONS = 'bamti_usine_jetons';

export const file = reactive({
  operations: [] as OperationLocale[],
  envoiEnCours: false,
  dernierEnvoi: '' as string, // ISO : dernier envoi réussi
});

let jetons: Record<string, Jeton> = {};

function lire<T>(cle: string, defaut: T): T {
  try {
    const brut = localStorage.getItem(cle);
    return brut ? (JSON.parse(brut) as T) : defaut;
  } catch {
    return defaut;
  }
}

function ecrire(cle: string, valeur: unknown): void {
  try {
    localStorage.setItem(cle, JSON.stringify(valeur));
  } catch {
    /* stockage plein ou indisponible */
  }
}

const enregistrerFile = () => ecrire(CLE_FILE, file.operations);
const enregistrerJetons = () => ecrire(CLE_JETONS, jetons);

// Au démarrage
export function chargerFile(): void {
  file.operations = lire<OperationLocale[]>(CLE_FILE, []);
  jetons = lire<Record<string, Jeton>>(CLE_JETONS, {});
}

export function ajouterOperation(op: Omit<OperationLocale, 'statut' | 'id_user' | 'nom_user'>): OperationLocale {
  const complete: OperationLocale = {
    ...op,
    statut: 'attente',
    id_user: session.user?.id ?? 0,
    nom_user: session.user?.nom || session.user?.login || '?',
  };
  if (!file.operations.some((o) => o.uuid === complete.uuid)) file.operations.push(complete);
  enregistrerFile();
  return complete;
}

export const enAttente = (idUser?: number): OperationLocale[] =>
  file.operations.filter((o) => o.statut === 'attente' && (idUser === undefined || o.id_user === idUser));

// Opération refusée par le serveur : retirée de la liste par la personne, après confirmation
export function retirerDeLaListe(uuid: string): void {
  file.operations = file.operations.filter((o) => !(o.uuid === uuid && o.statut === 'refusee'));
  enregistrerFile();
}

// ── Jetons gardés pour l'envoi ─────────────────────────────────────────────────
export function memoriserJeton(idUser: number, token: string, expireLe: number, nom: string): void {
  jetons[idUser] = { token, expireLe, nom };
  enregistrerJetons();
}

function jetonValide(idUser: number, maintenant = Date.now()): { token: string; tiers: boolean } | null {
  if (session.user?.id === idUser && session.token && session.expireLe > maintenant) {
    return { token: session.token, tiers: false };
  }
  const j = jetons[idUser];
  return j && j.expireLe > maintenant ? { token: j.token, tiers: true } : null;
}

// Plus rien à envoyer pour cette personne, et elle n'est pas connectée : on oublie son jeton
export function oublierJetonSiInutile(idUser: number): void {
  if (!jetons[idUser]) return;
  if (enAttente(idUser).length && jetons[idUser].expireLe > Date.now()) return;
  if (session.user?.id === idUser && session.token) return;
  delete jetons[idUser];
  enregistrerJetons();
}

// Personnes dont les opérations attendent leur connexion (jeton expiré ou absent)
export function attendentConnexion(maintenant = Date.now()): { nom: string; nombre: number }[] {
  const parPersonne = new Map<number, { nom: string; nombre: number }>();
  for (const o of enAttente()) {
    if (jetonValide(o.id_user, maintenant)) continue;
    const p = parPersonne.get(o.id_user) || { nom: o.nom_user, nombre: 0 };
    p.nombre++;
    parPersonne.set(o.id_user, p);
  }
  return [...parPersonne.values()];
}

// ── Envoi ──────────────────────────────────────────────────────────────────
interface ResultatSync {
  resultats: { acceptes: string[]; anomalies: { uuid: string }[]; erreurs: { uuid: string; message: string }[] };
}

class HorsLigne extends Error {}

function retirer(uuids: string[]): void {
  const a = new Set(uuids);
  file.operations = file.operations.filter((o) => !a.has(o.uuid));
}

function refuser(uuid: string, message: string): void {
  const o = file.operations.find((x) => x.uuid === uuid);
  if (o) Object.assign(o, { statut: 'refusee', message });
}

// Une personne : retraits et retours en un envoi groupé, puis production et pertes une par une
async function envoyerPour(idUser: number, jeton: { token: string; tiers: boolean }): Promise<void> {
  const options = { method: 'POST' as const, token: jeton.token, jetonTiers: jeton.tiers };
  const ops = enAttente(idUser);

  const bons = ops.filter((o) => o.type === 'enlever' || o.type === 'retourner');
  if (bons.length) {
    const r = await apiRequest<ResultatSync>('/api/scan/sync', {
      ...options,
      body: {
        operations: bons.map((o) => ({
          uuid: o.uuid,
          type: o.type,
          code: o.code,
          quantite: o.quantite,
          motif: o.motif ?? undefined,
          date_operation: o.date_operation,
        })),
      },
    });
    retirer(r.resultats.acceptes);
    for (const e of r.resultats.erreurs) refuser(e.uuid, e.message);
    enregistrerFile();
  }

  for (const o of ops.filter((x) => x.type === 'production' || x.type === 'perte')) {
    try {
      await apiRequest(o.type === 'production' ? '/api/scan/production' : '/api/scan/pertes', {
        ...options,
        body:
          o.type === 'production'
            ? {
                uuid: o.uuid,
                quantite: o.quantite,
                date_production: o.date_production,
                observation: o.observation,
                date_operation: o.date_operation,
              }
            : { uuid: o.uuid, quantite: o.quantite, motif: o.motif, date_operation: o.date_operation },
      });
      retirer([o.uuid]);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status === 0 || e.status === 401 || e.status >= 500) throw e;
      refuser(o.uuid, e.message); // refus définitif (ex. plus de 7 jours, date de production trop ancienne)
    } finally {
      enregistrerFile();
    }
  }
}

// Envoie tout ce qui peut l'être ; sans réseau, rien ne se perd (on réessaiera).
// Un appel pendant un envoi attend la fin de celui-ci (un seul envoi à la fois).
let envoiCourant: Promise<void> | null = null;

export function envoyerFile(): Promise<void> {
  if (envoiCourant) return envoiCourant;
  if (!enAttente().length || sansReseau()) return Promise.resolve();
  envoiCourant = envoyerTout().finally(() => {
    envoiCourant = null;
    file.envoiEnCours = false;
  });
  return envoiCourant;
}

async function envoyerTout(): Promise<void> {
  file.envoiEnCours = true;
  try {
    const personnes = [...new Set(enAttente().map((o) => o.id_user))];
    for (const idUser of personnes) {
      const jeton = jetonValide(idUser);
      if (!jeton) continue; // attend la connexion de la personne
      try {
        await envoyerPour(idUser, jeton);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          delete jetons[idUser]; // jeton refusé : ses opérations attendent sa prochaine connexion
          enregistrerJetons();
          continue;
        }
        if (e instanceof ApiError && e.status === 0) throw new HorsLigne();
        // erreur du serveur (500…) : on réessaiera plus tard
      }
      oublierJetonSiInutile(idUser);
    }
    file.dernierEnvoi = new Date().toISOString();
  } catch (e) {
    if (!(e instanceof HorsLigne)) throw e;
  }
}
