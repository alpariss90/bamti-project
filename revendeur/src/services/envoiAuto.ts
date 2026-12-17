// Envoi automatique de la file d'attente (ventes, versements, clients) sans que le revendeur y pense.
//
// Déclencheurs :
//   - quelques secondes après une saisie (la file d'attente grandit) ;
//   - au retour du réseau ;
//   - au retour de l'application au premier plan ;
//   - toutes les 5 minutes tant qu'il reste quelque chose à envoyer.
// Rien ne part sans réseau, sans connexion au serveur (jeton) ou sans rien en attente.
// Discret : aucune fenêtre ; l'état est affiché dans le menu (etatEnvoi). Le bouton « Synchroniser » reste.
// Un seul envoi à la fois : dataStore.syncPendingData met les envois en file.
import { reactive, watch, type WatchStopHandle } from 'vue';
import { dataStore } from '@/stores/dataStore';

export const DELAI_APRES_SAISIE_MS = 5000;
export const INTERVALLE_MS = 5 * 60 * 1000;
export const DELAI_RETOUR_RESEAU_MS = 2000;

// Un échec réseau isolé n'est pas affiché (il se réessaie tout seul) ; à partir de 2 échecs de suite, oui
const ECHECS_AVANT_ALERTE = 2;

export const etatEnvoi = reactive({
  enCours: false,
  dernierEnvoi: null as string | null, // heure du dernier envoi réussi, ex. « 10:42 »
  erreur: null as string | null, // problème qui dure (affiché en orange dans le menu)
  echecsDeSuite: 0,
});

interface OptionsEnvoiAuto {
  getToken: () => string | null | undefined;
  enLigne?: () => boolean;
  maintenant?: () => Date;
}

const heure = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Résultat d'un envoi (automatique ou bouton) : met à jour l'état affiché dans le menu
export function noterResultatEnvoi(resultat: { synced: number; errors: string[] }, quand = new Date()): void {
  etatEnvoi.echecsDeSuite = 0;
  etatEnvoi.dernierEnvoi = heure(quand);
  // Éléments refusés par le serveur : ils restent dans la file, le motif est affiché
  etatEnvoi.erreur = resultat.errors.length ? resultat.errors.join(' | ') : null;
}

export function noterEchecEnvoi(erreur: unknown): void {
  etatEnvoi.echecsDeSuite += 1;
  if (etatEnvoi.echecsDeSuite >= ECHECS_AVANT_ALERTE) {
    etatEnvoi.erreur = erreur instanceof Error ? erreur.message : 'Envoi impossible.';
  }
}

export function creerEnvoiAuto(options: OptionsEnvoiAuto) {
  const enLigne = options.enLigne || (() => navigator.onLine);
  const maintenant = options.maintenant || (() => new Date());

  let minuterieSaisie: ReturnType<typeof setTimeout> | null = null;
  let minuterieReseau: ReturnType<typeof setTimeout> | null = null;
  let intervalle: ReturnType<typeof setInterval> | null = null;
  let arreterSurveillance: WatchStopHandle | null = null;
  let actif = false;

  // Envoie maintenant si c'est possible ; ne lève jamais d'erreur (l'état affiché la montre)
  async function envoyer(): Promise<void> {
    const token = options.getToken();
    if (!actif || !token || !enLigne() || dataStore.getPendingCount() === 0) return;
    etatEnvoi.enCours = true;
    try {
      const resultat = await dataStore.syncPendingData(token, { exclureClientsSansVente: true });
      noterResultatEnvoi(resultat, maintenant());
    } catch (erreur) {
      noterEchecEnvoi(erreur);
    } finally {
      etatEnvoi.enCours = false;
    }
  }

  // Après une saisie : on attend quelques secondes (une vente suit souvent la création du client)
  function apresSaisie(): void {
    if (minuterieSaisie) clearTimeout(minuterieSaisie);
    minuterieSaisie = setTimeout(() => {
      minuterieSaisie = null;
      void envoyer();
    }, DELAI_APRES_SAISIE_MS);
  }

  const surRetourReseau = () => {
    if (minuterieReseau) clearTimeout(minuterieReseau);
    minuterieReseau = setTimeout(() => {
      minuterieReseau = null;
      void envoyer();
    }, DELAI_RETOUR_RESEAU_MS);
  };

  // Retour au premier plan (après un appel, une autre application…)
  const surVisibilite = () => {
    if (document.visibilityState === 'visible') void envoyer();
  };

  function demarrer(): void {
    if (actif) return;
    actif = true;
    window.addEventListener('online', surRetourReseau);
    document.addEventListener('visibilitychange', surVisibilite);
    intervalle = setInterval(() => void envoyer(), INTERVALLE_MS);
    // La file d'attente grandit = une saisie vient d'être faite
    arreterSurveillance = watch(
      () => dataStore.getPendingCount(),
      (nouveau, ancien) => {
        if (nouveau > ancien) apresSaisie();
      }
    );
    // Au démarrage : ce qui est resté sur le téléphone part tout de suite
    void envoyer();
  }

  function arreter(): void {
    actif = false;
    window.removeEventListener('online', surRetourReseau);
    document.removeEventListener('visibilitychange', surVisibilite);
    if (intervalle) clearInterval(intervalle);
    if (minuterieSaisie) clearTimeout(minuterieSaisie);
    if (minuterieReseau) clearTimeout(minuterieReseau);
    if (arreterSurveillance) arreterSurveillance();
    intervalle = minuterieSaisie = minuterieReseau = null;
    arreterSurveillance = null;
  }

  return { demarrer, arreter, envoyer, apresSaisie };
}
