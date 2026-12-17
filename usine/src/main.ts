import { App as AppCapacitor } from '@capacitor/app';
import { IonicVue } from '@ionic/vue';
import { createApp, watch } from 'vue';

import App from './App.vue';
import router from './router';
import { chargerCopieBons } from './services/bonsLocaux';
import { brancherBoutonRetour } from './services/boutonRetour';
import { demarrerEnvoiAuto, synchroniser } from './services/envoiAuto';
import { chargerFile } from './services/file';
import { chargerService } from './services/service';
import './services/horloge';
import { chargerSession, session } from './services/session';

/* Core CSS required for Ionic components to work properly */
import '@ionic/vue/css/core.css';

/* Basic CSS for apps built with Ionic */
import '@ionic/vue/css/normalize.css';
import '@ionic/vue/css/structure.css';
import '@ionic/vue/css/typography.css';

/* Optional CSS utils that can be commented out */
import '@ionic/vue/css/padding.css';
import '@ionic/vue/css/float-elements.css';
import '@ionic/vue/css/text-alignment.css';
import '@ionic/vue/css/text-transformation.css';
import '@ionic/vue/css/flex-utils.css';
import '@ionic/vue/css/display.css';

/* Thème clair uniquement (couleurs du logo BAMTI : theme/variables.css) */

/* Theme variables */
import './theme/variables.css';

// Reprend la session gardée (jeton de 7 jours) avant le premier écran
chargerSession();
// Opérations gardées sur le téléphone et copie des bons ouverts (hors ligne, fonctionnalité 8)
chargerFile();
chargerCopieBons();
// État du service de la personne connectée (services de l'usine) : hors ligne, l'écran suit l'état gardé
chargerService();

const app = createApp(App).use(IonicVue).use(router);

// Bouton « retour » d'Android : double appui pour quitter sur la connexion, rien sur l'accueil
brancherBoutonRetour(router);

// Session fermée (expirée, déconnexion) : retour à l'écran de connexion
watch(
  () => session.token,
  (token) => {
    if (!token && router.currentRoute.value.path !== '/connexion') router.replace('/connexion');
  },
);

router.isReady().then(() => {
  app.mount('#app');
  // Envoi automatique, même si personne n'est connecté (chaque opération part au nom de son auteur)
  demarrerEnvoiAuto();
  AppCapacitor.addListener('resume', () => synchroniser()).catch(() => undefined);
});
