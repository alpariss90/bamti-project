<template>
  <!-- Écran de réussite : grande coche animée (ou point d'exclamation si attention), titre, détail, actions -->
  <div class="marge-haut" data-test="succes">
    <div class="carte succes">
      <div class="coche" :class="{ attention }">
        <ion-icon :icon="attention ? alertOutline : checkmarkOutline" />
      </div>
      <h2>{{ titre }}</h2>
      <div class="detail"><slot /></div>
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { IonIcon } from '@ionic/vue';
import { alertOutline, checkmarkOutline } from 'ionicons/icons';

defineProps<{ titre: string; attention?: boolean }>();
</script>

<style scoped>
.marge-haut {
  padding-top: 20px;
}
.succes {
  text-align: center;
  padding: 32px 20px 20px;
}
.coche {
  width: 96px;
  height: 96px;
  margin: 0 auto 18px;
  border-radius: 50%;
  background: linear-gradient(135deg, #16a36a, #2fd08c);
  color: #fff;
  font-size: 3.4rem;
  display: grid;
  place-items: center;
  box-shadow: 0 12px 30px rgba(22, 163, 106, 0.35);
  animation: apparait 0.45s cubic-bezier(0.2, 1.4, 0.4, 1);
}
.coche.attention {
  background: linear-gradient(135deg, #e8a20c, #f5c04a);
  box-shadow: 0 12px 30px rgba(232, 162, 12, 0.35);
}
@keyframes apparait {
  from {
    transform: scale(0.3);
    opacity: 0;
  }
  to {
    transform: scale(1);
    opacity: 1;
  }
}
h2 {
  margin: 0 0 6px;
  font-size: 1.45rem;
  font-weight: 800;
}
.detail {
  color: var(--bamti-texte-doux);
  line-height: 1.5;
  margin: 0 0 20px;
}
.detail :slotted(strong) {
  white-space: nowrap;
}
</style>
