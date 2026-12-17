// Stock d'eau : stock du moment (GET /api/scan/stock) et, depuis l'Étape 2 fonctionnalité 7, production, pertes
// et inventaire (routes /api/scan/production, /pertes, /inventaire/… — server/controllers/scanStockController.js).
// En ligne pour l'instant (le hors ligne viendra à la fonctionnalité 8) ; un uuid par saisie contre les doublons.
import { ajouterOperation, envoyerFile } from './file';
import { apiRequest, DELAI_HORS_LIGNE_MS, estHorsLigne, sansReseau } from './http';
import { session } from './session';

export interface StockDuMoment {
  physique: number;
  engage: number;
  disponible: number;
}

const CLE_STOCK = 'bamti_usine_stock';

export async function lireStock(): Promise<StockDuMoment> {
  const r = await apiRequest<{ data: StockDuMoment }>('/api/scan/stock', { token: session.token });
  try {
    localStorage.setItem(CLE_STOCK, JSON.stringify({ stock: r.data, le: new Date().toISOString() }));
  } catch {
    /* stockage indisponible */
  }
  return r.data;
}

// Hors ligne : dernier stock connu, avec son heure (« au 10 h 42 ») ; le est vide si le chiffre vient du serveur
export async function lireStockOuGarde(): Promise<{ stock: StockDuMoment; le: string }> {
  try {
    return { stock: await lireStock(), le: '' };
  } catch (e) {
    if (!estHorsLigne(e)) throw e;
    try {
      const garde = JSON.parse(localStorage.getItem(CLE_STOCK) || 'null') as {
        stock: StockDuMoment;
        le: string;
      } | null;
      if (garde) return garde;
    } catch {
      /* rien de gardé */
    }
    throw e;
  }
}

// Espaces fines insécables (Intl) → espace simple
export const formaterNombre = (n: number): string =>
  new Intl.NumberFormat('fr-FR').format(n).replace(/[\u202f\u00a0]/g, ' ');

// ── Production ──────────────────────────────────────────────────────────────
export interface Production {
  id: number;
  quantite: number;
  observation: string | null;
  par: string | null;
  heure: string;
}

export interface ListeDuJour<T> {
  date: string;
  total: number;
  data: T[];
}

interface ReponseSaisie<T> {
  deja_recu: boolean;
  message: string;
  data: T;
}

export async function produire(
  saisie: {
    uuid: string;
    quantite: number;
    date_production: string;
    observation: string;
  },
  delai?: number,
): Promise<ReponseSaisie<{ id: number; quantite: number; date_production: string }>> {
  return apiRequest('/api/scan/production', {
    method: 'POST',
    token: session.token,
    delai,
    body: { ...saisie, date_operation: new Date().toISOString() },
  });
}

export async function productionsDuJour(): Promise<ListeDuJour<Production>> {
  return apiRequest('/api/scan/production', { token: session.token });
}

// ── Pertes ──────────────────────────────────────────────────────────────────
export interface Perte {
  id: number;
  quantite: number;
  motif: string;
  heure: string;
  par: string | null;
  annulee: boolean;
  anomalie: boolean;
}

export async function perdre(
  saisie: {
    uuid: string;
    quantite: number;
    motif: string;
  },
  delai?: number,
): Promise<ReponseSaisie<{ id: number; quantite: number; motif: string; anomalie: boolean }>> {
  return apiRequest('/api/scan/pertes', {
    method: 'POST',
    token: session.token,
    delai,
    body: { ...saisie, date_operation: new Date().toISOString() },
  });
}

export async function pertesDuJour(): Promise<ListeDuJour<Perte>> {
  return apiRequest('/api/scan/pertes', { token: session.token });
}

// ── Inventaire (deux temps : vérifier → écart montré → valider) ─────────────
export interface Verification {
  stock_compte: number;
  stock_calcule: number;
  ecart: number;
  uuid: string;
}

export async function verifierInventaire(stockCompte: number): Promise<Verification> {
  const r = await apiRequest<{ data: Verification }>('/api/scan/inventaire/verifier', {
    method: 'POST',
    token: session.token,
    body: { stock_compte: stockCompte },
  });
  return r.data;
}

// 409 = le stock a bougé depuis la vérification : il faut recompter (ApiError.status === 409)
export async function validerInventaire(
  v: Verification,
  observation: string,
): Promise<ReponseSaisie<{ id: number; stock_compte: number; stock_calcule: number; ecart: number }>> {
  return apiRequest('/api/scan/inventaire/valider', {
    method: 'POST',
    token: session.token,
    body: { uuid: v.uuid, stock_compte: v.stock_compte, stock_calcule: v.stock_calcule, observation },
  });
}

// ── Hors ligne (fonctionnalité 8) : production et pertes gardées sur le téléphone ──
export interface ResultatSaisie {
  local: boolean; // gardée sur le téléphone, envoyée plus tard
  deja_recu: boolean;
}

type SaisieProduction = Parameters<typeof produire>[0];
type SaisiePerte = Parameters<typeof perdre>[0];

async function enLigneOuGarder(
  envoi: () => Promise<{ deja_recu: boolean }>,
  garder: () => void,
): Promise<ResultatSaisie> {
  if (!sansReseau()) {
    try {
      const r = await envoi();
      envoyerFile().catch(() => undefined);
      return { local: false, deja_recu: r.deja_recu };
    } catch (e) {
      if (!estHorsLigne(e)) throw e;
    }
  }
  garder();
  envoyerFile().catch(() => undefined);
  return { local: true, deja_recu: false };
}

export const produireOuGarder = (saisie: SaisieProduction): Promise<ResultatSaisie> =>
  enLigneOuGarder(
    () => produire(saisie, DELAI_HORS_LIGNE_MS),
    () =>
      ajouterOperation({
        uuid: saisie.uuid,
        type: 'production',
        quantite: saisie.quantite,
        date_production: saisie.date_production,
        observation: saisie.observation,
        date_operation: new Date().toISOString(),
      }),
  );

export const perdreOuGarder = (saisie: SaisiePerte): Promise<ResultatSaisie> =>
  enLigneOuGarder(
    () => perdre(saisie, DELAI_HORS_LIGNE_MS),
    () =>
      ajouterOperation({
        uuid: saisie.uuid,
        type: 'perte',
        quantite: saisie.quantite,
        motif: saisie.motif,
        date_operation: new Date().toISOString(),
      }),
  );
