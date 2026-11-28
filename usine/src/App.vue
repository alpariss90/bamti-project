<template>
  <ion-app>
    <ion-router-outlet />

    <!-- Date, heure ou fuseau de la tablette faux pendant la session : rien ne peut être saisi (fonctionnalité 8) -->
    <div v-if="bloque" class="horloge-fausse" data-test="horloge-fausse">
      <div class="boite">
        <div class="pastille rouge grande"><ion-icon :icon="timeOutline" /></div>
        <h2>Réglez la date et l'heure</h2>
        <p data-test="message-horloge">{{ horloge.message }}</p>
        <p class="aide">
          Les opérations doivent porter la bonne date et la bonne heure.<br />
          Paramètres de la tablette → Date et heure → Réglage automatique.
        </p>
        <ion-button
          expand="block"
          class="bouton-principal"
          :disabled="verification"
          data-test="reverifier"
          @click="reverifier"
        >
          <ion-spinner v-if="verification" name="crescent" />
          <span v-else>J'ai réglé l'heure : vérifier</span>
        </ion-button>
        <p v-if="erreur" class="erreur">{{ erreur }}</p>
      </div>
    </div>
  </ion-app>
</template>

<script setup lang="ts">
import { IonApp, IonButton, IonIcon, IonRouterOutlet, IonSpinner } from '@ionic/vue';
import { timeOutline } from 'ionicons/icons';
import { computed, ref } from 'vue';

import { horloge } from '@/services/horloge';
import { messageErreur } from '@/services/http';
import { session } from '@/services/session';
import { lireStock } from '@/services/stock';

const verification = ref(false);
const erreur = ref('');
const bloque = computed(() => horloge.fausse && Boolean(session.token));

// N'importe quelle réponse du serveur revérifie l'horloge
async function reverifier() {
  verification.value = true;
  erreur.value = '';
  try {
    await lireStock();
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    verification.value = false;
  }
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
.boite {
  background: #fff;
  border-radius: 22px;
  padding: 28px 22px 22px;
  max-width: 420px;
  width: 100%;
  text-align: center;
}
.pastille.grande {
  width: 64px;
  height: 64px;
  font-size: 2rem;
  margin: 0 auto 12px;
  border-radius: 20px;
}
h2 {
  margin: 0 0 8px;
  font-weight: 800;
}
p {
  color: var(--bamti-texte);
  line-height: 1.45;
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.86rem;
}
.erreur {
  color: var(--ion-color-danger);
  font-size: 0.86rem;
}
</style>
