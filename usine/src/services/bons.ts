// Bons d'enlèvement : lecture, retrait, retour, et « Mes opérations » du jour.
// Routes du serveur : /api/scan/bons/…, /api/scan/mes-operations.
// Hors ligne (fonctionnalité 8) : sans réseau ou si le serveur ne répond pas en 5 s, le bon est lu dans la copie du
// téléphone et le retrait / retour reste sur le téléphone (file d'attente), envoyé automatiquement ensuite.
import { appliquer, bonLocal, copieBons, MESSAGE_BON_INCONNU } from './bonsLocaux';
import { formaterCode } from './code';
import { ajouterOperation, envoyerFile } from './file';
import { ApiError, apiRequest, DELAI_HORS_LIGNE_MS, estHorsLigne, sansReseau } from './http';
import { session } from './session';

export type StatutBon = 'ouvert' | 'partiel' | 'solde' | 'annule' | 'cloture';

export interface MouvementBon {
  type: string;
  quantite: number;
  date: string;
  par: string | null;
  source: string;
  anomalie: boolean;
}

export interface Bon {
  code: string;
  code_affiche: string;
  origine_type: string;
  origine: string;
  date_bon: string;
  beneficiaire: string | null;
  telephone: string | null;
  quantite_due: number;
  quantite_enlevee: number;
  reste: number;
  statut: StatutBon;
  est_revendeur: boolean;
  // Bon de sortie chauffeur : chargement et retour dans Livraisons → Sorties (en ligne obligatoire)
  est_sortie?: boolean;
  dernier_retrait: { date: string; par: string | null; quantite: number } | null;
  historique: MouvementBon[];
}

export interface Operation {
  uuid: string;
  type: string;
  quantite: number;
  date_operation: string;
  recu_le: string;
  anomalie: boolean;
  motif: string | null;
  bon: { code: string; code_affiche: string; beneficiaire: string | null } | null;
  tournee?: { code: string; code_affiche: string } | null; // départ / retour de tournée (Étape 3)
}

// Numéro unique d'une opération (anti-doublon : un double appui ne retire pas deux fois)
export function nouvelUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function lireBon(code: string, delai?: number): Promise<Bon> {
  const r = await apiRequest<{ data: Bon }>(`/api/scan/bons/${encodeURIComponent(code)}`, {
    token: session.token,
    delai,
  });
  return r.data;
}

interface ReponseOperation {
  deja_enregistre: boolean;
  data: Bon;
}

export async function retirer(code: string, quantite: number, uuid: string, delai?: number): Promise<ReponseOperation> {
  return apiRequest<ReponseOperation>('/api/scan/bons/enlever', {
    method: 'POST',
    token: session.token,
    delai,
    body: { code, quantite, uuid, date_operation: new Date().toISOString() },
  });
}

export async function ramener(
  code: string,
  quantite: number,
  motif: string,
  uuid: string,
  delai?: number,
): Promise<ReponseOperation> {
  return apiRequest<ReponseOperation>('/api/scan/bons/retourner', {
    method: 'POST',
    token: session.token,
    delai,
    body: { code, quantite, motif, uuid, date_operation: new Date().toISOString() },
  });
}

export async function mesOperations(): Promise<Operation[]> {
  const r = await apiRequest<{ data: Operation[] }>('/api/scan/mes-operations', { token: session.token });
  return r.data;
}

// ── Hors ligne (fonctionnalité 8) ──────────────────────────────────────────────

export interface LectureBon {
  bon: Bon;
  local: boolean; // lu dans la copie du téléphone
  copieDu: string; // ISO : date de la copie (si local)
}

// En ligne (5 s au plus), sinon copie du téléphone ; bon inconnu hors ligne : message clair
export async function lireBonOuLocal(code: string): Promise<LectureBon> {
  if (!sansReseau()) {
    try {
      return { bon: await lireBon(code, DELAI_HORS_LIGNE_MS), local: false, copieDu: '' };
    } catch (e) {
      if (!estHorsLigne(e)) throw e;
    }
  }
  const b = bonLocal(code);
  if (!b) throw new ApiError(MESSAGE_BON_INCONNU, 0);
  return { bon: b, local: true, copieDu: copieBons.genereLe };
}

export interface ResultatOperation {
  bon: Bon;
  local: boolean; // gardée sur le téléphone, envoyée plus tard
}

async function enLigneOuGarder(
  bon: Bon,
  type: 'enlever' | 'retourner',
  quantite: number,
  uuid: string,
  motif: string | null,
): Promise<ResultatOperation> {
  if (!sansReseau()) {
    try {
      const r =
        type === 'enlever'
          ? await retirer(bon.code, quantite, uuid, DELAI_HORS_LIGNE_MS)
          : await ramener(bon.code, quantite, String(motif), uuid, DELAI_HORS_LIGNE_MS);
      envoyerFile().catch(() => undefined); // au passage, ce qui attendait encore
      return { bon: r.data, local: false };
    } catch (e) {
      if (!estHorsLigne(e)) throw e;
    }
  }
  // Même uuid : si le serveur avait reçu l'opération malgré le délai, il ne la comptera pas deux fois
  const op = ajouterOperation({
    uuid,
    type,
    code: bon.code,
    code_affiche: bon.code_affiche || formaterCode(bon.code),
    beneficiaire: bon.beneficiaire,
    quantite,
    motif,
    date_operation: new Date().toISOString(),
  });
  const apres = appliquer(bon, type, quantite);
  if (type === 'enlever') apres.dernier_retrait = { date: op.date_operation, par: op.nom_user, quantite };
  envoyerFile().catch(() => undefined); // réessaie tout de suite (le réseau est peut-être juste lent)
  return { bon: apres, local: true };
}

export const retirerOuGarder = (bon: Bon, quantite: number, uuid: string): Promise<ResultatOperation> =>
  enLigneOuGarder(bon, 'enlever', quantite, uuid, null);

export const ramenerOuGarder = (bon: Bon, quantite: number, motif: string, uuid: string): Promise<ResultatOperation> =>
  enLigneOuGarder(bon, 'retourner', quantite, uuid, motif);
