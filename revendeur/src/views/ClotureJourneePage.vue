<template>
  <ion-page>
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button default-href="/home" /></ion-buttons>
        <ion-title>{{ renvoi ? 'Renvoyer l’argent' : 'Clôturer ma journée' }}</ion-title>
      </ion-toolbar>
    </ion-header>

    <ion-content class="ion-padding">
      <!-- Sans connexion : on bloque tout de suite (pas de résumé avec d'anciens chiffres) -->
      <ion-card v-if="erreurConnexion" color="warning" data-test="sans-connexion">
        <ion-card-content>
          <p><strong>{{ erreurConnexion }}</strong></p>
          <p>{{ renvoi ? 'Le renvoi de l’argent' : 'La clôture' }} nécessite Internet. Vos ventes restent sur le téléphone en attendant.</p>
          <ion-button expand="block" color="light" @click="charger">Réessayer</ion-button>
        </ion-card-content>
      </ion-card>

      <ion-card v-if="etat && !erreurConnexion">
        <ion-card-header>
          <ion-card-subtitle>Journée du {{ dateFR(etat.date) }}</ion-card-subtitle>
          <ion-card-title>Résumé</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          <p>Chargé : <strong>{{ etat.charge }}</strong> sachets<span v-if="estCharge(etat)"> (+ {{ bonusTotal(etat) }} de bonus)</span></p>
          <p>Vendu : <strong>{{ venduJour }}</strong> sachets</p>
          <p>Argent encaissé : <strong>{{ fmt(encaisse) }} F</strong></p>
          <p v-if="pendingCount > 0" class="aide">{{ pendingCount }} élément(s) encore sur le téléphone : ils seront envoyés d'abord.</p>
        </ion-card-content>
      </ion-card>

      <ion-card v-if="etat && !erreurConnexion && (encaisse > 0 || renvoi)">
        <ion-card-header><ion-card-title>Remise de l'argent</ion-card-title></ion-card-header>
        <ion-card-content>
          <ion-item>
            <ion-select v-model="idDestinataire" label="À qui remettez-vous l'argent ?" label-placement="stacked" placeholder="Choisir">
              <ion-select-option v-for="d in etat.destinataires" :key="d.id" :value="d.id">{{ d.nom }} ({{ d.profil }})</ion-select-option>
            </ion-select>
          </ion-item>
          <ion-item>
            <ion-input v-model.number="montant" type="number" min="0" label="Montant remis (F)" label-placement="stacked" />
          </ion-item>
          <ion-item v-if="Number(montant) < encaisse">
            <ion-textarea v-model="commentaire" label="Pourquoi remettez-vous moins ? (obligatoire)" label-placement="stacked" />
          </ion-item>
        </ion-card-content>
      </ion-card>
      <ion-card v-else-if="etat && !erreurConnexion && !renvoi">
        <ion-card-content><p><strong>Rien à remettre aujourd'hui</strong> : aucun argent encaissé.</p></ion-card-content>
      </ion-card>

      <ion-button v-if="!erreurConnexion" expand="block" color="warning" :disabled="occupe || !etat" @click="valider" data-test="valider-cloture">
        {{ occupe ? 'Envoi en cours…' : (renvoi ? 'Renvoyer l’argent' : 'Clôturer ma journée') }}
      </ion-button>
      <p v-if="!renvoi" class="aide">Après la clôture, vous ne pourrez plus vendre ni encaisser pour cette journée.</p>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardSubtitle,
  IonCardTitle,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonPage,
  IonSelect,
  IonSelectOption,
  IonTextarea,
  IonTitle,
  IonToolbar,
  onIonViewWillEnter,
} from '@ionic/vue';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { authStore } from '@/stores/auth';
import { dataStore } from '@/stores/dataStore';
import { bonusTotal, dateDuJour, estCharge, journeeStore } from '@/stores/journeeStore';
import { MESSAGE_SANS_CONNEXION } from '@/services/http';
import type { EtatJournee } from '@/types/data';

const route = useRoute();
const router = useRouter();

const etat = ref<EtatJournee | null>(null);
const idDestinataire = ref<number | null>(null);
const montant = ref<number>(0);
const commentaire = ref('');
const occupe = ref(false);
const erreurConnexion = ref<string | null>(null);

const date = computed(() => String(route.query.date || dateDuJour()));
const renvoi = computed(() => route.query.renvoi === '1');
// Vendu et argent encaissé d'après le téléphone (toutes les ventes et tous les versements du jour, envoyés ou non)
const venduJour = computed(() => journeeStore.venduDuJour(authStore.state.user?.id, date.value));
const encaisse = computed(() => journeeStore.encaisseDuJour(authStore.state.user?.id, date.value).total);
const pendingCount = computed(() => dataStore.getPendingCount());
const fmt = (n: number) => new Intl.NumberFormat('fr-FR').format(n);
const dateFR = journeeStore.dateFR;

// La clôture se fait avec le serveur : sans connexion, on s'arrête là avec un message clair
async function charger(): Promise<void> {
  erreurConnexion.value = null;
  etat.value = null;
  if (!navigator.onLine || !authStore.state.token) {
    erreurConnexion.value = MESSAGE_SANS_CONNEXION;
    return;
  }
  try {
    etat.value = await journeeStore.rafraichir(authStore.state.token, date.value);
  } catch (error) {
    erreurConnexion.value = error instanceof Error ? error.message : MESSAGE_SANS_CONNEXION;
    return;
  }
  montant.value = renvoi.value && etat.value?.remise ? etat.value.remise.montant_attendu : encaisse.value;
  idDestinataire.value = etat.value?.remise?.destinataire?.id ?? null;
  commentaire.value = '';
}

onIonViewWillEnter(charger);

async function valider(): Promise<void> {
  if (!authStore.state.token || !etat.value) return;
  const avecArgent = encaisse.value > 0 || renvoi.value;
  if (avecArgent && !idDestinataire.value) {
    window.alert('Choisissez à qui vous remettez l’argent.');
    return;
  }
  if (avecArgent && Number(montant.value) < encaisse.value && !commentaire.value.trim()) {
    window.alert('Vous remettez moins que l’argent encaissé : expliquez l’écart dans le commentaire.');
    return;
  }
  const message = renvoi.value
    ? `Renvoyer ${fmt(Number(montant.value))} F ?`
    : 'Après la clôture, vous ne pourrez plus rien faire pour cette journée. Confirmer ?';
  if (!window.confirm(message)) return;

  occupe.value = true;
  try {
    const corps = {
      date: date.value,
      ...(avecArgent ? { id_destinataire: idDestinataire.value, montant: Number(montant.value), commentaire: commentaire.value } : {}),
    };
    if (renvoi.value) {
      await journeeStore.renvoyerRemise(authStore.state.token, corps as { date: string; id_destinataire: number; montant: number; commentaire?: string });
    } else {
      await journeeStore.cloturer(authStore.state.token, corps);
    }
    if (authStore.state.token) await journeeStore.rafraichir(authStore.state.token).catch(() => undefined);
    await router.replace('/home');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur lors de la clôture.';
    if (message === MESSAGE_SANS_CONNEXION || !navigator.onLine) erreurConnexion.value = MESSAGE_SANS_CONNEXION;
    else window.alert(message);
  } finally {
    occupe.value = false;
  }
}
</script>

<style scoped>
p { margin: 8px 0; }
.aide { font-size: 12px; color: var(--ion-color-medium); }
</style>
