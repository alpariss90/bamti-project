<template>
  <ion-page>
    <!-- Page de connexion sur le modèle de « BAMTI Usine » (2026-12-12) ; le revendeur peut se connecter sans Internet -->
    <ion-content :fullscreen="true" class="fond-connexion">
      <div class="haut">
        <div class="logo-pastille">
          <img src="/img/logo.png" alt="Logo BAM.TI" />
        </div>
        <h1>BAMTI <span>Vendeur</span></h1>
        <p>Ma journée · Ventes · Clients · Commandes</p>
      </div>

      <div class="carte formulaire">
        <div class="titre-carte">
          <h2>Connexion</h2>
          <NetworkStatusBadge :is-online="isOnline" />
        </div>
        <p class="invite">Identifiez-vous pour commencer.</p>

        <form @submit.prevent="submit">
          <ion-input
            v-model="form.login"
            class="champ"
            label="Login"
            label-placement="floating"
            fill="outline"
            autocomplete="username"
            autocapitalize="off"
            data-test="login"
          >
            <ion-icon slot="start" :icon="personOutline" aria-hidden="true" />
          </ion-input>
          <ion-input
            v-model="form.password"
            class="champ"
            label="Mot de passe"
            label-placement="floating"
            fill="outline"
            type="password"
            autocomplete="current-password"
            data-test="mot-de-passe"
          >
            <ion-icon slot="start" :icon="lockClosedOutline" aria-hidden="true" />
            <ion-input-password-toggle slot="end" />
          </ion-input>

          <div v-if="infoMessage" class="message info" data-test="info">
            <ion-icon :icon="checkmarkCircleOutline" />
            <span>{{ infoMessage }}</span>
          </div>
          <div v-if="errorMessage" class="message erreur" data-test="erreur">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ errorMessage }}</span>
          </div>

          <ion-button type="submit" expand="block" class="bouton-principal" :disabled="loading" data-test="se-connecter">
            <ion-spinner v-if="loading" name="crescent" />
            <template v-else>
              Se connecter
              <ion-icon slot="end" :icon="arrowForwardOutline" />
            </template>
          </ion-button>
        </form>

        <p class="aide">
          <ion-icon :icon="wifiOutline" />
          La première connexion demande Internet. Ensuite, vous pouvez vous connecter sans Internet.
        </p>
      </div>

      <p class="pied">Eau de source pour toutes les populations</p>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonInputPasswordToggle,
  IonPage,
  IonSpinner,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  alertCircleOutline,
  arrowForwardOutline,
  checkmarkCircleOutline,
  lockClosedOutline,
  personOutline,
  wifiOutline,
} from 'ionicons/icons';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import NetworkStatusBadge from '@/components/NetworkStatusBadge.vue';
import { useNetworkStatus } from '@/composables/useNetworkStatus';
import { ApiError } from '@/services/http';
import { authStore } from '@/stores/auth';
import { dataStore } from '@/stores/dataStore';

const router = useRouter();
const { isOnline } = useNetworkStatus();

const form = reactive({
  login: '',
  password: '',
});

const loading = ref(false);
const infoMessage = ref('');
const errorMessage = ref('');

onIonViewWillEnter(async () => {
  await authStore.restoreSession();
  if (authStore.state.isAuthenticated) {
    await router.replace('/home');
  }
});

async function submit(): Promise<void> {
  errorMessage.value = '';
  infoMessage.value = '';
  loading.value = true;

  try {
    const result = await authStore.login(form.login, form.password, isOnline.value);
    // Tablette partagée : pas de connexion d'un autre revendeur tant que les envois du premier ne sont pas partis
    const refus = authStore.state.user ? await dataStore.refusConnexion(authStore.state.user.id) : null;
    if (refus) {
      authStore.logout();
      errorMessage.value = refus;
      return;
    }
    if (authStore.state.token && isOnline.value) {
      await dataStore.restoreFromServer(authStore.state.token);
    } else {
      await dataStore.hydrate();
    }
    infoMessage.value = result.message;
    await router.replace('/home');
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        errorMessage.value = 'Mauvais identifiants.';
      } else if (error.status === 403) {
        errorMessage.value = error.message || 'Acces refuse.';
      } else if (error.status === 400) {
        errorMessage.value = 'Veuillez remplir correctement le login et le mot de passe.';
      } else {
        errorMessage.value = error.message;
      }
      return;
    }

    errorMessage.value = error instanceof Error ? error.message : 'Erreur inconnue.';
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
/* Couleurs de « BAMTI Usine » (theme/variables.css de l'usine), gardées dans cette page seulement */
.fond-connexion {
  --bamti-degrade: linear-gradient(135deg, #2e3192 0%, #0a7fc9 55%, #29a9e8 100%);
  --bamti-texte-doux: #64748b;
  --background: #f3f6fa;
}
.haut {
  background: var(--bamti-degrade);
  color: #fff;
  text-align: center;
  padding: calc(env(safe-area-inset-top) + 44px) 24px 88px;
  border-radius: 0 0 36px 36px;
  position: relative;
  overflow: hidden;
}
/* Reflets d'eau discrets */
.haut::before,
.haut::after {
  content: '';
  position: absolute;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
}
.haut::before {
  width: 260px;
  height: 260px;
  top: -90px;
  right: -80px;
}
.haut::after {
  width: 180px;
  height: 180px;
  bottom: -70px;
  left: -50px;
}
.logo-pastille {
  width: 112px;
  height: 112px;
  margin: 0 auto 16px;
  border-radius: 50%;
  background: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2);
  position: relative;
  z-index: 1;
  overflow: hidden;
  border: 4px solid rgba(255, 255, 255, 0.6);
}
.logo-pastille img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  padding: 10px;
  border-radius: 50%;
  background: #fff;
}
h1 {
  margin: 0;
  font-size: 1.9rem;
  font-weight: 800;
  letter-spacing: 0.5px;
  position: relative;
  z-index: 1;
}
h1 span {
  font-weight: 400;
  opacity: 0.9;
}
.haut p {
  margin: 6px 0 0;
  font-size: 0.88rem;
  opacity: 0.85;
  position: relative;
  z-index: 1;
}
.carte {
  background: #fff;
  border-radius: 18px;
  box-shadow: 0 6px 20px rgba(20, 33, 61, 0.07), 0 1px 3px rgba(20, 33, 61, 0.06);
  color: #14213d;
}
.formulaire {
  margin: -56px 18px 0;
  padding: 24px 20px 20px;
  max-width: 440px;
  position: relative;
  z-index: 2;
}
@media (min-width: 480px) {
  .formulaire {
    margin-left: auto;
    margin-right: auto;
  }
}
.titre-carte {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 700;
}
.invite {
  margin: 4px 0 18px;
  color: var(--bamti-texte-doux);
  font-size: 0.92rem;
}
ion-input.champ {
  --background: #f7f9fc;
  --border-color: #e3e9f1;
  --border-radius: 14px;
  --highlight-color-focused: #0a7fc9;
  --padding-start: 14px;
  --padding-end: 14px;
  margin-bottom: 14px;
  font-size: 1rem;
}
.champ ion-icon {
  color: var(--bamti-texte-doux);
  margin-right: 8px;
}
.message {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 12px;
  font-size: 0.92rem;
  line-height: 1.35;
  margin: 12px 0;
}
.message ion-icon {
  font-size: 1.2rem;
  flex-shrink: 0;
  margin-top: 1px;
}
.message.erreur {
  background: #fdecee;
  color: #a82a33;
}
.message.info {
  background: #e8f3fb;
  color: #0b5d92;
}
ion-button.bouton-principal {
  margin-top: 8px;
  --background: var(--bamti-degrade);
  --background-activated: #075d96;
  --border-radius: 14px;
  --box-shadow: 0 12px 32px rgba(46, 49, 146, 0.18);
  height: 54px;
  font-weight: 700;
  font-size: 1rem;
  letter-spacing: 0.2px;
  text-transform: none;
}
.aide {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  color: var(--bamti-texte-doux);
  font-size: 0.82rem;
  margin: 16px 2px 0;
}
.aide ion-icon {
  flex-shrink: 0;
  font-size: 1rem;
  margin-top: 1px;
}
.pied {
  text-align: center;
  color: var(--bamti-texte-doux);
  font-size: 0.78rem;
  font-style: italic;
  margin: 24px 0 calc(env(safe-area-inset-bottom) + 16px);
}
</style>
