// Bouton « retour » d'Android (décision du 2026-12-17).
// Ionic intercepte ce bouton : sans règle, sur l'écran de connexion il ne se passait rien (l'application ne
// quittait jamais). Règle :
//   - écran de connexion : un appui affiche « Appuyez encore une fois pour quitter » ; un second appui dans les
//     2 secondes ferme l'application (les données hors ligne sont déjà gardées sur l'appareil) ;
//   - accueil : rien (pas de retour vers l'écran de connexion, pas de sortie) ;
//   - autres écrans : retour à l'écran précédent, comme avant.
// Les fenêtres ouvertes (alertes, choix, menus) se ferment toujours d'abord : elles ont une priorité plus haute.
import { App } from '@capacitor/app';
import { toastController } from '@ionic/vue';
import type { Router } from 'vue-router';

export const PAGE_CONNEXION = '/connexion';
export const PAGES_ACCUEIL: readonly string[] = ['/onglets/accueil'];
export const DELAI_QUITTER_MS = 2000;
export const MESSAGE_QUITTER = 'Appuyez encore une fois pour quitter';
// Au-dessus de la navigation d'Ionic (0), en dessous des menus (99) et des fenêtres (100)
export const PRIORITE_RETOUR = 10;

export type ActionRetour = 'avertir' | 'quitter' | 'rien' | 'normal';

/** Que faire d'un appui sur « retour » (dernierAppui : heure de l'appui précédent sur l'écran de connexion). */
export function actionRetour(chemin: string, dernierAppui: number | null, maintenant: number): ActionRetour {
  if (chemin === PAGE_CONNEXION) {
    return dernierAppui !== null && maintenant - dernierAppui <= DELAI_QUITTER_MS ? 'quitter' : 'avertir';
  }
  if (PAGES_ACCUEIL.includes(chemin)) return 'rien';
  return 'normal';
}

type EvenementRetour = Event & {
  detail: { register: (priorite: number, gestion: (suivant: () => void) => void) => void };
};

/** Branche la règle une seule fois, au démarrage de l'application. */
export function brancherBoutonRetour(router: Router): void {
  let dernierAppui: number | null = null;
  document.addEventListener('ionBackButton', (ev) => {
    (ev as EvenementRetour).detail.register(PRIORITE_RETOUR, (suivant) => {
      const maintenant = Date.now();
      const action = actionRetour(router.currentRoute.value.path, dernierAppui, maintenant);
      if (action === 'normal') {
        suivant();
      } else if (action === 'avertir') {
        dernierAppui = maintenant;
        toastController
          .create({ message: MESSAGE_QUITTER, duration: DELAI_QUITTER_MS, position: 'bottom' })
          .then((t) => t.present())
          .catch(() => undefined);
      } else if (action === 'quitter') {
        dernierAppui = null;
        App.exitApp().catch(() => undefined);
      }
      // 'rien' : l'appui est absorbé
    });
  });
}
