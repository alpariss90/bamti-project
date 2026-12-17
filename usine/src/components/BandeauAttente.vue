<template>
  <!-- Opérations encore sur le téléphone (hors ligne, fonctionnalité 8) : toujours visible tant qu'il en reste -->
  <div v-if="nombre > 0" class="bandeau-attente" data-test="bandeau-attente">
    <ion-icon :icon="cloudUploadOutline" class="icone" />
    <div class="texte">
      <strong data-test="nombre-attente">{{ nombre }} opération{{ nombre > 1 ? 's' : '' }} sur le téléphone</strong>
      <span v-for="p in enAttenteDeConnexion" :key="p.nom" class="detail">
        dont {{ p.nombre }} {{ de(p.nom) }} : attend{{ p.nombre > 1 ? 'ent' : '' }} sa connexion
      </span>
      <span v-if="!enAttenteDeConnexion.length" class="detail">Envoi automatique dès que le réseau revient.</span>
    </div>
    <button type="button" class="envoyer" :disabled="file.envoiEnCours" data-test="envoyer" @click="envoyer">
      <ion-spinner v-if="file.envoiEnCours" name="crescent" />
      <span v-else>Envoyer</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { IonIcon, IonSpinner } from '@ionic/vue';
import { cloudUploadOutline } from 'ionicons/icons';
import { computed } from 'vue';

import { synchroniser } from '@/services/envoiAuto';
import { attendentConnexion, enAttente, file } from '@/services/file';

const nombre = computed(() => enAttente().length);
// Lit la file et la session (réactives) : se met à jour quand la personne se reconnecte
const enAttenteDeConnexion = computed(() => attendentConnexion());

// « de Malan », « d'Issa »
const de = (nom: string) => (/^[aeiouyéèêàâîïôûh]/i.test(nom) ? `d'${nom}` : `de ${nom}`);

function envoyer() {
  synchroniser();
}
</script>

<style scoped>
.bandeau-attente {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  background: #fff4dc;
  color: #6b4700;
  border-bottom: 1px solid #f3dca6;
}
.icone {
  font-size: 1.5rem;
  flex-shrink: 0;
}
.texte {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}
.texte strong {
  font-size: 0.92rem;
}
.detail {
  font-size: 0.78rem;
}
.envoyer {
  border: 0;
  border-radius: 999px;
  padding: 8px 14px;
  min-width: 82px;
  min-height: 34px;
  background: #8a5d00;
  color: #fff;
  font-family: inherit;
  font-weight: 700;
  font-size: 0.85rem;
  display: grid;
  place-items: center;
}
.envoyer:disabled {
  opacity: 0.7;
}
.envoyer ion-spinner {
  width: 18px;
  height: 18px;
  color: #fff;
}
</style>
