// Revendeurs (Étape 2, fonctionnalité 6) : liste du jour, chargement par le numéro du bon, retour du soir.
// EN LIGNE OBLIGATOIRE : ces opérations créent la dette et ferment la journée.
// Routes du serveur : /api/scan/revendeurs/… (server/controllers/scanRevendeurController.js).
import { ref } from 'vue';

import { apiRequest } from './http';
import { aLeDroit, session } from './session';
import { actualiserCompteurSorties } from './sorties';
import { actualiserCompteurTournees } from './tournees';

export interface ACharger {
  id_chargement: number;
  revendeur: string;
  quantite: number;
  bonus: number;
  total: number;
  code: string | null;
  code_affiche: string | null;
}

export interface Charge {
  id_journee: number;
  revendeur: string;
  charge: number;
  bonus: number;
  vendu: number;
  reste_a_vendre: number;
}

export interface RetourAFaire {
  id_journee: number;
  revendeur: string;
  date: string;
  cloture_par: string | null;
}

export interface ListeDuJour {
  date: string;
  a_charger: ACharger[];
  charges: Charge[];
  retours_a_faire: RetourAFaire[];
}

export interface Chargement {
  revendeur: string;
  quantite: number;
  bonus: number;
  total: number;
  statut: string;
}

export interface PreparationRetour {
  id_journee: number;
  revendeur: string;
  date: string;
  cloture_par: string | null;
  charge: number;
  bonus: number;
  vendu: number;
  doit_ramener: number;
  encaisse: number;
  remise: { statut: string; destinataire: string; montant: number } | null;
}

export interface SaisieRetourServeur {
  ramene: number;
  bonus_ramene: number;
  bonus: 'correct' | 'manque';
  manque_bonus: number | null;
  commentaire: string;
}

export interface ResultatRetour {
  ramene: number;
  bonus_ramene: number;
  manque_sachets: number;
  manque_bonus: number;
  dette: number;
  surplus: number;
  anomalie: boolean;
}

export async function listeDuJour(): Promise<ListeDuJour> {
  const r = await apiRequest<ListeDuJour>('/api/scan/revendeurs', { token: session.token });
  majCompteur(r);
  return { date: r.date, a_charger: r.a_charger, charges: r.charges, retours_a_faire: r.retours_a_faire };
}

export async function chargerBon(code: string): Promise<{ message: string; data: Chargement }> {
  return apiRequest('/api/scan/revendeurs/charger', { method: 'POST', token: session.token, body: { code } });
}

export async function preparerRetour(idJournee: number | string): Promise<PreparationRetour> {
  const r = await apiRequest<{ data: PreparationRetour }>(`/api/scan/revendeurs/retour/${idJournee}`, {
    token: session.token,
  });
  return r.data;
}

export async function enregistrerRetour(
  idJournee: number | string,
  saisie: SaisieRetourServeur,
): Promise<{ message: string; data: ResultatRetour }> {
  return apiRequest(`/api/scan/revendeurs/retour/${idJournee}`, { method: 'POST', token: session.token, body: saisie });
}

// ── Compteur de l'onglet Revendeurs (actions à faire par l'usine) ──────────────
// Mis à jour à l'ouverture de l'application, à l'accueil et à l'ouverture de l'onglet ; pas d'interrogation
// permanente du serveur (batterie, données). Le gestionnaire (consultation) n'a pas de compteur.
export const compteurRevendeurs = ref(0);

export function nombreAFaire(liste: Pick<ListeDuJour, 'a_charger' | 'retours_a_faire'>, droits: string[]): number {
  return (
    (droits.includes('journees_revendeur.charger') ? liste.a_charger.length : 0) +
    (droits.includes('journees_revendeur.retour') ? liste.retours_a_faire.length : 0)
  );
}

function majCompteur(liste: Pick<ListeDuJour, 'a_charger' | 'retours_a_faire'>): void {
  compteurRevendeurs.value = nombreAFaire(liste, session.droits);
}

// Sans réseau : on garde le dernier compteur connu. Met aussi à jour ceux des tournées et des sorties chauffeur
// (onglet Livraisons).
export async function actualiserCompteur(): Promise<void> {
  void actualiserCompteurTournees();
  void actualiserCompteurSorties();
  if (!aLeDroit('journees_revendeur.charger') && !aLeDroit('journees_revendeur.retour')) {
    compteurRevendeurs.value = 0;
    return;
  }
  try {
    await listeDuJour();
  } catch {
    /* hors ligne : rien */
  }
}
