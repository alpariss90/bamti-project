<template>
  <ion-page>
    <ion-tabs>
      <ion-router-outlet></ion-router-outlet>
      <ion-tab-bar slot="bottom">
        <ion-tab-button v-for="o in onglets" :key="o.nom" :tab="o.nom" :href="o.chemin" :data-test="`onglet-${o.nom}`">
          <ion-icon aria-hidden="true" :icon="ICONES[o.nom]" />
          <ion-label>{{ o.titre }}</ion-label>
          <ion-badge
            v-if="o.nom === 'revendeurs' && compteurLivraisons > 0"
            color="danger"
            data-test="compteur-revendeurs"
          >
            {{ compteurLivraisons }}
          </ion-badge>
        </ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  </ion-page>
</template>

<script setup lang="ts">
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { IonBadge, IonIcon, IonLabel, IonPage, IonRouterOutlet, IonTabBar, IonTabButton, IonTabs } from '@ionic/vue';
import { cubeOutline, homeOutline, personCircleOutline, peopleOutline, qrCodeOutline } from 'ionicons/icons';
import { computed, onMounted, onUnmounted } from 'vue';

import { ongletsVisibles } from '@/services/onglets';
import { actualiserCompteur, compteurRevendeurs } from '@/services/revendeurs';
import { compteurSorties } from '@/services/sorties';
import { compteurTournees } from '@/services/tournees';
import { session } from '@/services/session';

const ICONES: Record<string, string> = {
  accueil: homeOutline,
  scanner: qrCodeOutline,
  revendeurs: peopleOutline,
  stock: cubeOutline,
  moi: personCircleOutline,
};

const onglets = computed(() => ongletsVisibles(session.droits));
// Pastille de l'onglet Livraisons : revendeurs (à charger, retours) + tournées (à charger, à rentrer)
// + sorties chauffeur (à charger, en ville)
const compteurLivraisons = computed(() => compteurRevendeurs.value + compteurTournees.value + compteurSorties.value);

// Compteur de l'onglet Revendeurs : à l'ouverture de l'application et quand elle revient au premier plan
let ecoute: PluginListenerHandle | null = null;
onMounted(async () => {
  actualiserCompteur();
  ecoute = await App.addListener('resume', () => actualiserCompteur()).catch(() => null);
});
onUnmounted(() => {
  ecoute?.remove();
});
</script>
