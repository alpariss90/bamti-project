<template>
  <ion-page>
    <en-tete titre="Stock" />
    <ion-content>
      <ion-refresher slot="fixed" @ionRefresh="rafraichir($event)">
        <ion-refresher-content />
      </ion-refresher>

      <div class="bandeau">
        <h2>Stock d'eau</h2>
        <p>Production, pertes et inventaire.</p>
      </div>

      <!-- Stock du moment -->
      <div class="carte stock" data-test="carte-stock">
        <div class="carte-titre">
          <ion-icon :icon="waterOutline" />
          En ce moment
          <ion-spinner v-if="chargement" name="dots" class="mini-chargement" />
        </div>
        <div v-if="erreur" class="message erreur" data-test="erreur-stock">
          <ion-icon :icon="cloudOfflineOutline" />
          <span>{{ erreur }}</span>
        </div>
        <div v-if="stockLe" class="message info" data-test="stock-garde">
          <ion-icon :icon="cloudOfflineOutline" />
          <span>Pas de réseau : dernier chiffre connu, au {{ heure(stockLe) }}.</span>
        </div>
        <div v-if="stock" class="chiffres">
          <div>
            <span class="valeur bleu" data-test="disponible">{{ formaterNombre(stock.disponible) }}</span>
            <span class="libelle">disponibles</span>
          </div>
          <div>
            <span class="valeur">{{ formaterNombre(stock.physique) }}</span>
            <span class="libelle">à l'usine</span>
          </div>
          <div>
            <span class="valeur">{{ formaterNombre(stock.engage) }}</span>
            <span class="libelle">réservés</span>
          </div>
        </div>
      </div>

      <div v-if="enSecours" class="marge">
        <div class="message attention" data-test="secours">
          <ion-icon :icon="alertCircleOutline" />
          <span>Vous saisissez en secours : normalement fait par l'usine.</span>
        </div>
      </div>

      <!-- Tuiles -->
      <div class="tuiles">
        <button
          v-if="aLeDroit('stock_sachet.produire')"
          type="button"
          class="tuile"
          data-test="tuile-production"
          @click="router.push('/onglets/stock/production')"
        >
          <span class="pastille vert"><ion-icon :icon="addCircleOutline" /></span>
          <span class="texte">
            <span class="titre">Production</span>
            <span class="sous-titre">Sachets sortis des machines</span>
          </span>
          <span class="chiffre">
            <strong data-test="total-production">{{
              totalProduction === null ? '—' : formaterNombre(totalProduction)
            }}</strong>
            <small>aujourd'hui</small>
          </span>
        </button>

        <button
          v-if="aLeDroit('stock.perte')"
          type="button"
          class="tuile"
          data-test="tuile-pertes"
          @click="router.push('/onglets/stock/pertes')"
        >
          <span class="pastille rouge"><ion-icon :icon="trashOutline" /></span>
          <span class="texte">
            <span class="titre">Pertes</span>
            <span class="sous-titre">Sachets abîmés ou cassés</span>
          </span>
          <span class="chiffre">
            <strong data-test="total-pertes">{{ totalPertes === null ? '—' : formaterNombre(totalPertes) }}</strong>
            <small>aujourd'hui</small>
          </span>
        </button>

        <button
          v-if="aLeDroit('stock.inventaire')"
          type="button"
          class="tuile"
          data-test="tuile-inventaire"
          @click="router.push('/onglets/stock/inventaire')"
        >
          <span class="pastille indigo"><ion-icon :icon="clipboardOutline" /></span>
          <span class="texte">
            <span class="titre">Inventaire</span>
            <span class="sous-titre">Compter le stock et corriger l'écart</span>
          </span>
          <ion-icon class="fleche" :icon="chevronForwardOutline" />
        </button>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  IonContent,
  IonIcon,
  IonPage,
  IonRefresher,
  IonRefresherContent,
  IonSpinner,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  addCircleOutline,
  alertCircleOutline,
  chevronForwardOutline,
  clipboardOutline,
  cloudOfflineOutline,
  trashOutline,
  waterOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import { messageErreur } from '@/services/http';
import { aLeDroit, session } from '@/services/session';
import { heure } from '@/services/regles';
import {
  formaterNombre,
  lireStockOuGarde,
  pertesDuJour,
  productionsDuJour,
  type StockDuMoment,
} from '@/services/stock';

const router = useRouter();
const stock = ref<StockDuMoment | null>(null);
const stockLe = ref('');
const totalProduction = ref<number | null>(null);
const totalPertes = ref<number | null>(null);
const chargement = ref(false);
const erreur = ref('');

const enSecours = computed(() => session.user?.profil === 'gestionnaire');

async function charger() {
  chargement.value = true;
  erreur.value = '';
  try {
    const s = await lireStockOuGarde();
    stock.value = s.stock;
    stockLe.value = s.le;
    // Chiffres du jour : seulement avec le réseau (sinon « — »)
    const [p, pe] = await Promise.all([
      aLeDroit('stock_sachet.produire') ? productionsDuJour().catch(() => null) : null,
      aLeDroit('stock.perte') ? pertesDuJour().catch(() => null) : null,
    ]);
    totalProduction.value = p ? p.total : null;
    totalPertes.value = pe ? pe.total : null;
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    chargement.value = false;
  }
}

async function rafraichir(evenement: CustomEvent) {
  await charger();
  (evenement.target as HTMLIonRefresherElement).complete();
}

onIonViewWillEnter(charger);
</script>

<style scoped>
.marge {
  margin: 0 16px 12px;
}
.mini-chargement {
  margin-left: auto;
  height: 18px;
}
.chiffres {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  text-align: center;
}
.valeur {
  display: block;
  font-size: 1.3rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.valeur.bleu {
  color: var(--bamti-bleu);
  font-size: 1.6rem;
}
.libelle {
  font-size: 0.76rem;
  color: var(--bamti-texte-doux);
}
.tuiles {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0 16px 20px;
}
.tuile {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  text-align: left;
  border: 0;
  border-radius: var(--bamti-rayon);
  background: var(--bamti-carte);
  box-shadow: var(--bamti-ombre);
  padding: 16px;
  font-family: inherit;
  color: var(--bamti-texte);
}
.tuile:active {
  transform: scale(0.98);
}
.texte {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.titre {
  font-weight: 800;
  font-size: 1.05rem;
}
.sous-titre {
  font-size: 0.82rem;
  color: var(--bamti-texte-doux);
}
.chiffre {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.chiffre strong {
  font-size: 1.3rem;
  font-variant-numeric: tabular-nums;
}
.chiffre small {
  font-size: 0.72rem;
  color: var(--bamti-texte-doux);
}
.fleche {
  font-size: 1.4rem;
  color: var(--bamti-texte-doux);
}
</style>
