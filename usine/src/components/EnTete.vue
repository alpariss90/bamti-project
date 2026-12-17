<template>
  <!-- En-tête commun : dégradé du logo, titre, petit logo à droite ; bouton retour si « retour » est donné ;
       bandeau des opérations encore sur le téléphone (fonctionnalité 8) -->
  <ion-header class="entete-marque ion-no-border">
    <ion-toolbar class="barre-marque">
      <ion-buttons v-if="retour" slot="start">
        <ion-back-button :default-href="retour" text="" color="light" data-test="retour" />
      </ion-buttons>
      <ion-title>{{ titre }}</ion-title>
      <div slot="end" class="mini-logo">
        <img src="/img/logo.png" alt="" />
      </div>
    </ion-toolbar>
    <bandeau-attente />
  </ion-header>
</template>

<script setup lang="ts">
import { IonBackButton, IonButtons, IonHeader, IonTitle, IonToolbar } from '@ionic/vue';

import BandeauAttente from './BandeauAttente.vue';

defineProps<{ titre: string; retour?: string }>();
</script>

<style scoped>
.mini-logo {
  width: 36px;
  height: 36px;
  margin-right: 14px;
  border-radius: 50%;
  background: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  overflow: hidden;
}
.mini-logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  padding: 3px;
}
ion-back-button {
  --color: #fff;
}
</style>
