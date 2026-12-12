// Services de l'usine (fonctionnalité 4, 2026-12-12). Une personne du profil « usine » ne travaille que pendant son
// service OUVERT (ouvert par le gestionnaire ou l'admin sur le site). Règles côté serveur : server/services/serviceUsine.js.
//
//   - pas de service ouvert → écran « Service non ouvert » (App.vue) : rien ne peut être saisi ;
//   - « Terminer mon service » (onglet Moi) : en ligne ; les opérations restées sur la tablette partent d'abord ; les
//     opérations refusées doivent être retirées d'abord → « fin demandée » : écran « Service terminé » ;
//   - « Annuler la fin de mon service » (en ligne), tant que le gestionnaire n'a pas confirmé ;
//   - le gestionnaire confirme sur le site → le service est fermé (écran « Service non ouvert »).
// L'état est gardé sur la tablette (au nom de la personne) : hors ligne, un service ouvert permet de continuer.
import { reactive } from 'vue';

import { enAttente, envoyerFile, file } from './file';
import { apiRequest, quandServiceFerme, sansReseau, MESSAGE_SANS_CONNEXION } from './http';
import { session } from './session';

export type StatutService = 'ouvert' | 'fin_demandee';

export interface EtatService {
  actif: boolean; // la règle est en route sur le serveur
  soumis: boolean; // la personne connectée y est soumise (profil usine)
  service: { id: number; statut: StatutService; ouvert_le: string; fin_demandee_le: string | null } | null;
}

interface Garde extends EtatService {
  idUser: number;
}

const CLE = 'bamti_usine_service';

export const etatService = reactive<EtatService & { idUser: number | null }>({
  actif: false,
  soumis: false,
  service: null,
  idUser: null,
});

// Ce qui bloque la personne connectée : null (elle peut travailler), « ferme » (pas de service ouvert) ou
// « fin_demandee » (elle a terminé son service, en attente de la confirmation du gestionnaire)
export function blocage(): 'ferme' | 'fin_demandee' | null {
  if (!session.user || etatService.idUser !== session.user.id || !etatService.soumis) return null;
  if (!etatService.service) return 'ferme';
  return etatService.service.statut === 'fin_demandee' ? 'fin_demandee' : null;
}

function enregistrer(): void {
  try {
    if (etatService.idUser === null) localStorage.removeItem(CLE);
    else localStorage.setItem(CLE, JSON.stringify({ ...etatService }));
  } catch {
    /* stockage indisponible */
  }
}

// Nouvel état reçu du serveur (connexion, GET /service, terminer, annuler) pour la personne connectée
export function appliquerEtat(etat: EtatService | undefined | null): void {
  if (!session.user) return;
  Object.assign(etatService, {
    actif: Boolean(etat?.actif),
    soumis: Boolean(etat?.soumis),
    service: etat?.service ?? null,
    idUser: session.user.id,
  });
  enregistrer();
}

// Au démarrage : l'état gardé, seulement s'il est celui de la personne connectée
export function chargerService(): void {
  try {
    const brut = localStorage.getItem(CLE);
    const g = brut ? (JSON.parse(brut) as Garde) : null;
    if (g && session.user && g.idUser === session.user.id) {
      Object.assign(etatService, { actif: g.actif, soumis: g.soumis, service: g.service, idUser: g.idUser });
      return;
    }
  } catch {
    /* état illisible : ignoré */
  }
  Object.assign(etatService, { actif: false, soumis: false, service: null, idUser: null });
}

// Demande l'état au serveur (en ligne) ; sans réseau, l'état gardé reste
export async function rafraichirService(): Promise<void> {
  if (!session.token || !session.user || sansReseau()) return;
  const r = await apiRequest<{ etat: EtatService }>('/api/scan/service', { token: session.token });
  appliquerEtat(r.etat);
}

// « Terminer mon service » : en ligne ; tout ce que la personne a fait doit être arrivé au serveur
export async function terminerService(): Promise<string> {
  if (!session.user) throw new Error('Vous n’êtes pas connecté.');
  if (sansReseau()) throw new Error(`${MESSAGE_SANS_CONNEXION} Il faut Internet pour terminer votre service.`);
  const moi = session.user.id;
  await envoyerFile().catch(() => undefined);
  const refusees = file.operations.filter((o) => o.id_user === moi && o.statut === 'refusee').length;
  if (refusees) {
    throw new Error(
      `${refusees} opération${refusees > 1 ? 's ont été refusées' : ' a été refusée'} par le serveur : ` +
        'regardez-la dans l’onglet Accueil et retirez-la de la liste (prévenez le gestionnaire), puis recommencez.',
    );
  }
  const reste = enAttente(moi).length;
  if (reste) {
    throw new Error(
      `${reste} opération${reste > 1 ? 's sont encore' : ' est encore'} sur la tablette et n’${reste > 1 ? 'ont' : 'a'} ` +
        'pas pu partir : vérifiez Internet et recommencez.',
    );
  }
  const r = await apiRequest<{ message: string; etat: EtatService }>('/api/scan/service/terminer', {
    method: 'POST',
    token: session.token,
  });
  appliquerEtat(r.etat);
  return r.message;
}

// « Annuler la fin de mon service » : en ligne ; refusé par le serveur si le gestionnaire a déjà confirmé
export async function annulerFinService(): Promise<string> {
  if (sansReseau()) throw new Error(`${MESSAGE_SANS_CONNEXION} Il faut Internet pour annuler la fin de votre service.`);
  try {
    const r = await apiRequest<{ message: string; etat: EtatService }>('/api/scan/service/annuler-fin', {
      method: 'POST',
      token: session.token,
    });
    appliquerEtat(r.etat);
    return r.message;
  } catch (e) {
    await rafraichirService().catch(() => undefined); // ex. déjà fermé : l'écran suit le vrai état
    throw e;
  }
}

// Une opération refusée par le serveur parce que le service n'est pas ouvert : l'état est relu
quandServiceFerme(() => {
  rafraichirService().catch(() => undefined);
});
