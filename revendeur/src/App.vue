<template>
  <ion-app>
    <ion-split-pane content-id="main-content" when="lg" v-if="authStore.state.isAuthenticated">
      <ion-menu content-id="main-content">
        <ion-content>
          <ion-list>
            <div class="menu-logo">
              <img src="/img/logo.ico" alt="Logo BAMTI" class="menu-logo-img" />
            </div>
            <ion-list-header>BAMTI Revendeur</ion-list-header>
            <ion-note>{{ authStore.state.user?.nom }}</ion-note>

            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/home" router-direction="root">
                <ion-label>Ma journée</ion-label>
              </ion-item>
            </ion-menu-toggle>
            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/ventes" router-direction="root">
                <ion-label>Liste des ventes</ion-label>
              </ion-item>
            </ion-menu-toggle>
            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/clients" router-direction="root">
                <ion-label>Liste des clients</ion-label>
              </ion-item>
            </ion-menu-toggle>
            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/recette/jour" router-direction="root">
                <ion-label>Recette du jour</ion-label>
              </ion-item>
            </ion-menu-toggle>
            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/recette/periode" router-direction="root">
                <ion-label>Recette par période</ion-label>
              </ion-item>
            </ion-menu-toggle>
          <!--  <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/mise-a-jour" router-direction="root">
                <ion-icon :icon="cloudDownloadOutline" slot="start" />
                <ion-label>Mise à jour données</ion-label>
              </ion-item>
            </ion-menu-toggle> -->
            <ion-item button :disabled="syncing" @click="syncData">
              <ion-spinner v-if="syncing" name="dots" slot="start" style="width:18px;height:18px" />
              <ion-icon v-else :icon="syncOutline" slot="start" />
              <ion-label>{{ syncing ? 'Synchronisation...' : `Synchroniser (${pendingCount})` }}</ion-label>
            </ion-item>
            <!-- Envoi automatique (services/envoiAuto.ts) : état discret, sans fenêtre -->
            <div class="etat-envoi" :class="classeEtatEnvoi" data-test="etat-envoi">{{ texteEtatEnvoi }}</div>
          <!--   <ion-item button color="danger" @click="cleanLocalData">
              <ion-label>Clean local (DEV)</ion-label>
            </ion-item> -->
            <ion-menu-toggle :auto-hide="false">
              <ion-item router-link="/changer-mot-de-passe" router-direction="root">
                <ion-icon :icon="lockClosedOutline" slot="start" />
                <ion-label>Changer mon mot de passe</ion-label>
              </ion-item>
            </ion-menu-toggle>
            <ion-item button @click="logout">
              <ion-label>Deconnexion</ion-label>
            </ion-item>
          </ion-list>
        </ion-content>
      </ion-menu>
      <ion-router-outlet id="main-content" />
    </ion-split-pane>
    <ion-router-outlet v-else />
  </ion-app>
</template>

<script setup lang="ts">
import {
  IonApp,
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonMenu,
  IonMenuToggle,
  IonNote,
  IonRouterOutlet,
  IonSpinner,
  IonSplitPane,
} from '@ionic/vue';
import { cloudDownloadOutline, lockClosedOutline, syncOutline } from 'ionicons/icons';
import { useRouter } from 'vue-router';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { authStore } from '@/stores/auth';
import { dataStore } from '@/stores/dataStore';
import { creerEnvoiAuto, etatEnvoi, noterEchecEnvoi, noterResultatEnvoi } from '@/services/envoiAuto';

const router = useRouter();
const pendingCount = computed(() => dataStore.getPendingCount());
const syncing = ref(false);

// Envoi automatique : actif seulement quand le revendeur est connecté
const envoiAuto = creerEnvoiAuto({ getToken: () => authStore.state.token });

const texteEtatEnvoi = computed(() => {
  if (etatEnvoi.enCours) return 'Envoi en cours…';
  if (etatEnvoi.erreur) return `⚠ Envoi impossible : ${etatEnvoi.erreur}`;
  if (pendingCount.value > 0) return `⏳ ${pendingCount.value} en attente d'envoi`;
  return etatEnvoi.dernierEnvoi ? `✓ Tout est envoyé — dernier envoi ${etatEnvoi.dernierEnvoi}` : '✓ Tout est envoyé';
});
const classeEtatEnvoi = computed(() => (etatEnvoi.erreur ? 'erreur' : pendingCount.value > 0 ? 'attente' : 'ok'));

onMounted(async () => {
  await dataStore.hydrate();
  if (authStore.state.isAuthenticated) envoiAuto.demarrer();
});

watch(
  () => authStore.state.isAuthenticated,
  (connecte) => (connecte ? envoiAuto.demarrer() : envoiAuto.arreter())
);

onUnmounted(() => envoiAuto.arreter());

async function logout(): Promise<void> {
  envoiAuto.arreter();
  authStore.logout();
  await router.replace('/login');
}

async function syncData(): Promise<void> {
  if (!navigator.onLine || !authStore.state.token) {
    window.alert('Synchronisation impossible: connexion internet indisponible.');
    return;
  }

  syncing.value = true;
  try {
    const result = await dataStore.syncPendingData(authStore.state.token);
    noterResultatEnvoi(result);
    let message = '';
    if (result.errors.length) {
      message = `Synchronisation partielle: ${result.synced} element(s) traite(s).`;
      message += `\nErreurs: ${result.errors.join(' | ')}`;
    } else if (result.synced > 0) {
      message = `Synchronisation terminee (${result.synced} element(s)).`;
    } else {
      message = 'Aucune donnee en attente.';
    }
    window.alert(message);
  } catch (error) {
    noterEchecEnvoi(error);
    window.alert(error instanceof Error ? error.message : 'Erreur de synchronisation.');
  } finally {
    syncing.value = false;
  }
}

function cleanLocalData(): void {
  const confirmClean = window.confirm('Supprimer toutes les donnees locales (mode DEV) ?');
  if (!confirmClean) {
    return;
  }
  dataStore.clearLocalDevData();
  window.alert('Donnees locales nettoyees.');
}
</script>

<style scoped>
.menu-logo {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 20px 16px 8px;
}

.etat-envoi {
  padding: 2px 16px 8px 56px;
  font-size: 12px;
  line-height: 1.3;
}
.etat-envoi.ok { color: var(--ion-color-success, #2dd36f); }
.etat-envoi.attente { color: var(--ion-color-medium, #92949c); }
.etat-envoi.erreur { color: var(--ion-color-warning-shade, #b26a00); font-weight: 600; }

.menu-logo-img {
  width: 90px;
  height: 90px;
  object-fit: contain;
  border-radius: 16px;
}
</style>
