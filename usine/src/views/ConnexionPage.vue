<template>
  <ion-page>
    <ion-content :fullscreen="true" class="fond-connexion">
      <div class="haut">
        <div class="logo-pastille">
          <img src="/img/logo.png" alt="Logo BAM.TI" />
        </div>
        <h1>BAMTI <span>Usine</span></h1>
        <p>Retraits · Chargements · Production · Stock</p>
      </div>

      <div class="carte formulaire">
        <h2>Connexion</h2>
        <p class="invite">Identifiez-vous pour commencer.</p>

        <div v-if="session.message" class="message attention" data-test="message-session">
          <ion-icon :icon="timeOutline" />
          <span>{{ session.message }}</span>
        </div>

        <form @submit.prevent="valider">
          <ion-input
            v-model="login"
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
            v-model="motDePasse"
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

          <div v-if="erreur" class="message erreur" data-test="erreur">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>

          <ion-button
            type="submit"
            expand="block"
            class="bouton-principal"
            :disabled="enCours"
            data-test="se-connecter"
          >
            <ion-spinner v-if="enCours" name="crescent" />
            <template v-else>
              Se connecter
              <ion-icon slot="end" :icon="arrowForwardOutline" />
            </template>
          </ion-button>
        </form>

        <p class="aide">
          <ion-icon :icon="wifiOutline" />
          La connexion demande Internet. Ensuite, vous restez connecté 7 jours.
        </p>
      </div>

      <p class="pied">Eau de source pour toutes les populations</p>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { IonButton, IonContent, IonIcon, IonInput, IonInputPasswordToggle, IonPage, IonSpinner } from '@ionic/vue';
import {
  alertCircleOutline,
  arrowForwardOutline,
  lockClosedOutline,
  personOutline,
  timeOutline,
  wifiOutline,
} from 'ionicons/icons';
import { ref } from 'vue';
import { useRouter } from 'vue-router';

import { connecter } from '@/services/auth';
import { messageErreur } from '@/services/http';
import { session } from '@/services/session';

const router = useRouter();
const login = ref('');
const motDePasse = ref('');
const erreur = ref('');
const enCours = ref(false);

async function valider() {
  erreur.value = '';
  enCours.value = true;
  try {
    await connecter(login.value, motDePasse.value);
    motDePasse.value = '';
    await router.replace('/onglets/accueil');
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    enCours.value = false;
  }
}
</script>

<style scoped>
.fond-connexion {
  --background: var(--bamti-fond);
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
.formulaire {
  margin: -56px 18px 0;
  padding: 24px 20px 20px;
  max-width: 440px;
}
@media (min-width: 480px) {
  .formulaire {
    margin-left: auto;
    margin-right: auto;
  }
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
.champ ion-icon {
  color: var(--bamti-texte-doux);
  margin-right: 8px;
}
.bouton-principal {
  margin-top: 8px;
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
