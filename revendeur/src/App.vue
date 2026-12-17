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
              <ion-item router-link="/commandes" router-direction="root" data-test="menu-commandes">
                <ion-label>Commandes à livrer</ion-label>
                <ion-badge v-if="nbMesCommandes > 0" slot="end" color="warning">{{ nbMesCommandes }}</ion-badge>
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

    <!-- Date, heure ou fuseau du téléphone faux pendant la session (vu à une réponse du serveur) : rien ne peut être
         saisi tant que ce n'est pas réglé (2026-12-12, même règle que « BAMTI Usine ») -->
    <div v-if="horlogeBloque" class="horloge-fausse" data-test="horloge-fausse">
      <div class="boite">
        <h2>Réglez la date et l'heure</h2>
        <p data-test="message-horloge">{{ horloge.message }}</p>
        <p class="aide">
          Les ventes et les paiements doivent porter la bonne date.<br />
          Paramètres du téléphone → Date et heure → Réglage automatique.
        </p>
        <ion-button expand="block" :disabled="verificationHorloge" data-test="reverifier" @click="reverifierHorloge">
          <ion-spinner v-if="verificationHorloge" name="crescent" />
          <span v-else>J'ai réglé l'heure : vérifier</span>
        </ion-button>
        <p v-if="erreurHorloge" class="erreur-horloge">{{ erreurHorloge }}</p>
      </div>
    </div>
  </ion-app>
</template>

<script setup lang="ts">
import {
  IonApp,
  IonBadge,
  IonButton,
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
import { commandesStore } from '@/stores/commandesStore';
import { creerEnvoiAuto, etatEnvoi, noterEchecEnvoi, noterResultatEnvoi } from '@/services/envoiAuto';
import { horloge } from '@/services/horloge';

const router = useRouter();

// Horloge du téléphone fausse pendant la session : écran bloquant ; « vérifier » redemande au serveur (toute réponse
// revérifie l'horloge)
const horlogeBloque = computed(() => horloge.fausse && authStore.state.isAuthenticated);
const verificationHorloge = ref(false);
const erreurHorloge = ref('');
async function reverifierHorloge(): Promise<void> {
  verificationHorloge.value = true;
  erreurHorloge.value = '';
  try {
    await authStore.refreshProfile();
  } catch (e) {
    erreurHorloge.value = e instanceof Error ? e.message : 'Erreur de communication avec le serveur.';
  } finally {
    verificationHorloge.value = false;
  }
}

const pendingCount = computed(() => dataStore.getPendingCount());
// Commandes prises en charge et pas encore livrées (connues même sans réseau)
const nbMesCommandes = computed(() => commandesStore.nombreMesCommandes(authStore.state.user?.id));
const syncing = ref(false);

// Envoi automatique : actif seulement quand le revendeur est connecté
const envoiAuto = creerEnvoiAuto({ getToken: () => authStore.state.token });

// Correction G1 : ventes / versements refusés qui attendent la décision du gestionnaire
const refuseesCount = computed(() => dataStore.getRefuseesCount());

const texteEtatEnvoi = computed(() => {
  if (etatEnvoi.enCours) return 'Envoi en cours…';
  if (refuseesCount.value > 0) return `⛔ ${refuseesCount.value} envoi(s) refusé(s) : appelez le gestionnaire`;
  if (etatEnvoi.erreur) return `⚠ Envoi impossible : ${etatEnvoi.erreur}`;
  if (pendingCount.value > 0) return `⏳ ${pendingCount.value} en attente d'envoi`;
  return etatEnvoi.dernierEnvoi ? `✓ Tout est envoyé — dernier envoi ${etatEnvoi.dernierEnvoi}` : '✓ Tout est envoyé';
});
const classeEtatEnvoi = computed(() => (refuseesCount.value > 0 || etatEnvoi.erreur ? 'erreur' : pendingCount.value > 0 ? 'attente' : 'ok'));

onMounted(async () => {
  await dataStore.hydrate();
  if (authStore.state.isAuthenticated) envoiAuto.demarrer();
});

// « Mes commandes » du revendeur connecté (nombre affiché dans le menu, même sans réseau)
watch(
  () => authStore.state.user?.id ?? null,
  (id) => commandesStore.hydrate(id),
  { immediate: true }
);

watch(
  () => authStore.state.isAuthenticated,
  (connecte) => (connecte ? envoiAuto.demarrer() : envoiAuto.arreter())
);

onUnmounted(() => envoiAuto.arreter());

async function logout(): Promise<void> {
  const avertissement = dataStore.avertissementDeconnexion();
  if (avertissement && !window.confirm(avertissement)) return;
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
    } else if (!result.refusees && !(result.rejetes || []).length) {
      message = 'Aucune donnee en attente.';
    }
    // Correction G1 : refus en attente du gestionnaire, rejets décidés
    const sautDeLigne = '\n';
    if (result.refusees) message += `${message ? sautDeLigne : ''}${result.refusees} envoi(s) refusé(s) attend(ent) la décision du gestionnaire : appelez-le.`;
    if ((result.rejetes || []).length) message += `${message ? sautDeLigne : ''}${(result.rejetes || []).join(sautDeLigne)}`;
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
.horloge-fausse {
  position: fixed;
  inset: 0;
  z-index: 30000;
  background: rgba(20, 33, 61, 0.92);
  display: grid;
  place-items: center;
  padding: 20px;
}
.horloge-fausse .boite {
  background: #fff;
  color: #222;
  border-radius: 18px;
  padding: 24px 20px 20px;
  max-width: 420px;
  width: 100%;
  text-align: center;
}
.horloge-fausse .aide { font-size: 13px; color: #666; }
.erreur-horloge { color: var(--ion-color-danger); }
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
