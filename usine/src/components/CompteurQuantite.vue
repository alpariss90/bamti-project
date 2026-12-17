<template>
  <!-- Saisie d'une quantité de sachets : − / champ / +, bornée entre min (1 par défaut) et max (sans limite si absent) -->
  <div class="compteur">
    <button
      type="button"
      class="pas"
      :disabled="valeur <= plancher"
      aria-label="Moins"
      data-test="moins"
      @click="changer(-1)"
    >
      <ion-icon :icon="removeOutline" />
    </button>
    <input
      class="nombre"
      type="number"
      inputmode="numeric"
      :min="plancher"
      :max="max"
      :value="modelValue ?? ''"
      data-test="quantite"
      @input="saisir(($event.target as HTMLInputElement).value)"
    />
    <button
      type="button"
      class="pas"
      :disabled="max !== undefined && valeur >= max"
      aria-label="Plus"
      data-test="plus"
      @click="changer(1)"
    >
      <ion-icon :icon="addOutline" />
    </button>
  </div>
  <div class="sous">
    sachets<template v-if="max !== undefined"> · maximum {{ max }}</template>
  </div>
</template>

<script setup lang="ts">
import { IonIcon } from '@ionic/vue';
import { addOutline, removeOutline } from 'ionicons/icons';
import { computed } from 'vue';

const props = withDefaults(defineProps<{ modelValue: number | null; max?: number; min?: number }>(), {
  max: undefined,
  min: 1,
});
const emit = defineEmits<{ 'update:modelValue': [valeur: number | null] }>();

const valeur = computed(() => Number(props.modelValue) || 0);
const plancher = computed(() => props.min);

function changer(pas: number) {
  const n = Math.max(plancher.value, valeur.value + pas);
  emit('update:modelValue', props.max === undefined ? n : Math.min(props.max, n));
}

function saisir(texte: string) {
  emit('update:modelValue', texte === '' ? null : Number(texte));
}
</script>

<style scoped>
.compteur {
  display: flex;
  align-items: center;
  gap: 12px;
}
.pas {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  border: 0;
  background: rgba(10, 127, 201, 0.12);
  color: var(--bamti-bleu);
  font-size: 1.6rem;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.pas:disabled {
  opacity: 0.35;
}
.pas:active:not(:disabled) {
  transform: scale(0.94);
}
.nombre {
  flex: 1;
  min-width: 0;
  height: 64px;
  border-radius: 16px;
  border: 2px solid var(--bamti-bord);
  background: #f7f9fc;
  text-align: center;
  font-family: inherit;
  font-size: 2rem;
  font-weight: 800;
  color: var(--bamti-texte);
  outline: none;
  -moz-appearance: textfield;
  appearance: textfield;
}
.nombre:focus {
  border-color: var(--bamti-bleu);
  background: #fff;
}
.nombre::-webkit-outer-spin-button,
.nombre::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.sous {
  text-align: center;
  color: var(--bamti-texte-doux);
  font-size: 0.8rem;
  margin-top: 6px;
}
</style>
