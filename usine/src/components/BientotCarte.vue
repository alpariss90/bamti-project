<template>
  <div class="carte bientot" data-test="bientot">
    <div class="pastille indigo">
      <ion-icon :icon="icone || constructOutline" />
    </div>
    <div>
      <span class="etiquette">Bientôt</span>
      <h3>{{ titre }}</h3>
      <p>{{ texte }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IonIcon } from '@ionic/vue';
import { constructOutline } from 'ionicons/icons';

defineProps<{ titre: string; texte: string; icone?: string }>();
</script>

<style scoped>
.bientot {
  display: flex;
  gap: 14px;
  align-items: flex-start;
}
.etiquette {
  display: inline-block;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: var(--bamti-indigo);
  background: rgba(46, 49, 146, 0.08);
  padding: 3px 8px;
  border-radius: 999px;
}
h3 {
  margin: 8px 0 4px;
  font-size: 1.05rem;
  font-weight: 700;
}
p {
  margin: 0;
  color: var(--bamti-texte-doux);
  font-size: 0.9rem;
  line-height: 1.4;
}
</style>
