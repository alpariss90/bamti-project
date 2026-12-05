<template>
  <ion-page>
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Commandes à livrer</ion-title>
      </ion-toolbar>
    </ion-header>

    <!-- Commandes livrées par les revendeurs (fonctionnalité 4) : prendre en charge une commande et la livrer avec
         ses propres sachets. Prendre / renoncer demande Internet ; « Mes commandes » reste sur le téléphone. -->
    <ion-content class="ion-padding">
      <ion-refresher slot="fixed" @ionRefresh="tirerPourActualiser">
        <ion-refresher-content />
      </ion-refresher>

      <div class="top-row">
        <NetworkStatusBadge :is-online="isOnline" />
        <span class="maj" v-if="majTexte">Liste de {{ majTexte }}</span>
      </div>

      <ion-card v-if="!isOnline" color="medium" data-test="hors-ligne">
        <ion-card-content>
          Pas de réseau{{ majTexte ? ` : liste de ${majTexte}` : '' }}. Prendre ou renoncer à une commande demande Internet.
        </ion-card-content>
      </ion-card>

      <p v-if="erreur" class="refus" data-test="erreur">{{ erreur }}</p>

      <ion-card data-test="reste">
        <ion-card-content>
          <template v-if="etatJour && etatJour.chargement?.statut === 'chargee'">
            Il vous reste <strong>{{ decision.reste }}</strong> sachet(s) à vendre<span v-if="reserve > 0">, en plus des
            <strong>{{ reserve }}</strong> réservés pour vos commandes ({{ etatJour.charge }} chargés)</span>.
          </template>
          <template v-else>Faites-vous charger à l'usine pour prendre une commande.</template>
        </ion-card-content>
      </ion-card>

      <h2 class="titre">Mes commandes ({{ mesCommandes.length }})</h2>
      <p v-if="!mesCommandes.length" class="aide">Aucune commande prise en charge.</p>
      <ion-card v-for="c in mesCommandes" :key="`m${c.id}`" :data-test="`mienne-${c.id}`">
        <ion-card-header>
          <ion-card-subtitle>Commande n° {{ c.id }}<span v-if="c.date_prise"> · prise à {{ heure(c.date_prise) }}</span></ion-card-subtitle>
          <ion-card-title>{{ c.client || 'Client' }}</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          <p><strong>{{ c.quantite }}</strong> sachets · {{ fmt(c.montant) }} F ({{ fmt(c.prix_unitaire) }} F le sachet)</p>
          <p v-if="c.adresse">{{ c.adresse }}</p>
          <p v-if="c.telephone"><a :href="`tel:${c.telephone}`">Appeler le {{ c.telephone }}</a></p>
          <ion-button color="success" :disabled="occupe" @click="ouvrirLivraison(c)" :data-test="`livrer-${c.id}`">Livrée</ion-button>
          <ion-button fill="outline" color="medium" :disabled="occupe || !isOnline" @click="renoncer(c)">Je renonce</ion-button>
        </ion-card-content>
      </ion-card>
      <p v-if="livreesAujourdhui > 0" class="aide" data-test="livrees">{{ livreesAujourdhui }} commande(s) livrée(s) aujourd'hui depuis ce téléphone
        (voir « Liste des ventes »).</p>

      <h2 class="titre">Commandes disponibles ({{ disponibles.length }})</h2>
      <p v-if="!disponibles.length" class="aide">Aucune commande disponible pour l'instant. Tirez l'écran vers le bas pour actualiser.</p>
      <p v-else-if="!peutPrendre" class="aide" data-test="pas-charge">Faites-vous charger à l'usine pour prendre une commande.</p>
      <ion-card v-for="c in disponibles" :key="`d${c.id}`" :data-test="`dispo-${c.id}`">
        <ion-card-header>
          <ion-card-subtitle>
            Commande n° {{ c.id }} · {{ dateFR(c.date_commande) }}
            <ion-badge v-if="c.en_retard" color="danger">En retard</ion-badge>
          </ion-card-subtitle>
          <ion-card-title>{{ c.client || 'Client' }}</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          <p><strong>{{ c.quantite }}</strong> sachets · {{ fmt(c.montant) }} F</p>
          <p v-if="c.adresse">{{ c.adresse }}</p>
          <p v-if="c.telephone"><a :href="`tel:${c.telephone}`">Appeler le {{ c.telephone }}</a></p>
          <ion-button :disabled="occupe || !isOnline || !peutPrendre" @click="prendre(c)">Je prends en charge</ion-button>
        </ion-card-content>
      </ion-card>
      <!-- Livrer la commande (fonctionnalité 5) : client, quantité et prix de la commande, non modifiables -->
      <ion-modal :is-open="!!aLivrer" @didDismiss="fermerLivraison">
        <ion-header>
          <ion-toolbar>
            <ion-title>Livrer la commande</ion-title>
            <ion-buttons slot="end"><ion-button @click="fermerLivraison">Fermer</ion-button></ion-buttons>
          </ion-toolbar>
        </ion-header>
        <ion-content class="ion-padding" v-if="aLivrer">
          <p>Client : <strong>{{ aLivrer.client || 'Client' }}</strong></p>
          <p>Commande n° {{ aLivrer.id }} : <strong>{{ aLivrer.quantite }}</strong> sachets × {{ fmt(aLivrer.prix_unitaire) }} F =
            <strong>{{ fmt(aLivrer.montant) }} F</strong></p>
          <p class="aide">Quantité et prix de la commande : ils ne se changent pas.</p>
          <ion-radio-group v-model="mode">
            <ion-item><ion-radio value="tout">Payé tout ({{ fmt(aLivrer.montant) }} F)</ion-radio></ion-item>
            <ion-item><ion-radio value="partie">Payé une partie</ion-radio></ion-item>
            <ion-item><ion-radio value="rien">Pas payé</ion-radio></ion-item>
          </ion-radio-group>
          <ion-item v-if="mode === 'partie'">
            <ion-input v-model="montant" type="number" label="Montant reçu (F)" label-placement="stacked" inputmode="numeric" />
          </ion-item>
          <ion-item>
            <ion-input v-model="observation" label="Observation (facultatif)" label-placement="stacked" />
          </ion-item>
          <ion-button expand="block" color="success" class="ion-margin-top" :disabled="occupe || !mode" @click="enregistrerLivraison">
            Enregistrer la livraison
          </ion-button>
        </ion-content>
      </ion-modal>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  IonBadge,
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
  IonMenuButton,
  IonModal,
  IonPage,
  IonRadio,
  IonRadioGroup,
  IonRefresher,
  IonRefresherContent,
  IonTitle,
  IonToolbar,
  onIonViewWillEnter,
} from '@ionic/vue';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import NetworkStatusBadge from '@/components/NetworkStatusBadge.vue';
import { useNetworkStatus } from '@/composables/useNetworkStatus';
import { authStore } from '@/stores/auth';
import { dataStore } from '@/stores/dataStore';
import { journeeStore } from '@/stores/journeeStore';
import { commandesStore, type ModePaiementLivraison } from '@/stores/commandesStore';
import type { CommandeRevendeur } from '@/types/data';

const router = useRouter();
const { isOnline } = useNetworkStatus();
const occupe = ref(false);
const erreur = ref('');

const userId = computed(() => authStore.state.user?.id ?? null);
const mesCommandes = computed(() => commandesStore.state.mesCommandes);
const disponibles = computed(() => commandesStore.state.disponibles);
const peutPrendre = computed(() => commandesStore.state.peutPrendre);
const etatJour = computed(() => journeeStore.state.etat);
const decision = computed(() => journeeStore.decisionVente(authStore.state.user?.id));
const reserve = computed(() => journeeStore.reserveCommandes(authStore.state.user?.id));

const fmt = (n: number) => new Intl.NumberFormat('fr-FR').format(n);
const dateFR = journeeStore.dateFR;
const heure = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const majTexte = computed(() => (commandesStore.state.majLe ? heure(commandesStore.state.majLe) : ''));

async function actualiser(): Promise<void> {
  erreur.value = '';
  if (!authStore.state.token || !isOnline.value) return;
  try {
    await commandesStore.rafraichir(authStore.state.token, userId.value);
    await journeeStore.rafraichir(authStore.state.token);
  } catch (e) {
    erreur.value = e instanceof Error ? e.message : 'Erreur de communication avec le serveur.';
  }
}

async function executer(travail: (token: string) => Promise<unknown>): Promise<void> {
  if (!authStore.state.token) return;
  if (!isOnline.value) {
    window.alert('Connectez-vous à Internet pour cette action.');
    return;
  }
  occupe.value = true;
  erreur.value = '';
  try {
    await travail(authStore.state.token);
    await journeeStore.rafraichir(authStore.state.token).catch(() => undefined);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur de communication avec le serveur.';
    window.alert(message);
    // La liste a pu changer (commande prise par un autre) : on la recharge
    await commandesStore.rafraichir(authStore.state.token, userId.value).catch(() => undefined);
  } finally {
    occupe.value = false;
  }
}

function prendre(c: CommandeRevendeur): void {
  const texte = `Prendre la commande de ${c.client || 'ce client'} : ${c.quantite} sachets, ${fmt(c.montant)} F ? Vous la livrerez avec vos sachets.`;
  if (window.confirm(texte)) void executer((token) => commandesStore.prendre(token, userId.value, c.id));
}

function renoncer(c: CommandeRevendeur): void {
  if (window.confirm(`Renoncer à la commande de ${c.client || 'ce client'} ? Elle redeviendra disponible pour les autres.`)) {
    void executer((token) => commandesStore.renoncer(token, userId.value, c.id));
  }
}

// ── Livraison (fonctionnalité 5) : marche aussi sans réseau ──
const aLivrer = ref<CommandeRevendeur | null>(null);
const mode = ref<ModePaiementLivraison | ''>('');
const montant = ref<string | number>('');
const observation = ref('');
const livreesAujourdhui = computed(() => commandesStore.livreesAujourdhui());

function ouvrirLivraison(c: CommandeRevendeur): void {
  aLivrer.value = c;
  mode.value = '';
  montant.value = '';
  observation.value = '';
}

function fermerLivraison(): void {
  aLivrer.value = null;
}

async function enregistrerLivraison(): Promise<void> {
  const c = aLivrer.value;
  const user = authStore.state.user;
  if (!c || !user || !mode.value) return;
  const reste = mode.value === 'tout' ? 0 : c.montant - (mode.value === 'partie' ? Number(montant.value) || 0 : 0);
  const paiementTexte = mode.value === 'tout' ? 'Payé tout.' : `${mode.value === 'rien' ? 'Pas payé' : 'Payé en partie'} : ${fmt(reste)} F restent dus par le client.`;
  if (!window.confirm(`Livrer ${c.quantite} sachets à ${c.client || 'ce client'} ? ${paiementTexte}`)) return;
  occupe.value = true;
  try {
    await commandesStore.livrer(user.id, c, { mode: mode.value, montant: Number(montant.value), observation: observation.value }, journeeStore.state.etat);
    aLivrer.value = null;
    window.alert('Livraison enregistrée : elle sera envoyée automatiquement.');
  } catch (e) {
    window.alert(e instanceof Error ? e.message : 'Livraison impossible.');
  } finally {
    occupe.value = false;
  }
}

async function tirerPourActualiser(ev: CustomEvent): Promise<void> {
  await actualiser();
  (ev.target as HTMLIonRefresherElement).complete();
}

onIonViewWillEnter(async () => {
  if (!authStore.state.isAuthenticated) {
    await router.replace('/login');
    return;
  }
  journeeStore.hydrate();
  commandesStore.hydrate(userId.value);
  await dataStore.hydrate();
  await actualiser();
});
</script>

<style scoped>
.top-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.maj { font-size: 12px; color: var(--ion-color-medium); }
.titre { font-size: 18px; margin: 18px 0 6px; }
.aide { font-size: 13px; color: var(--ion-color-medium); }
.refus { color: var(--ion-color-danger); }
p { margin: 6px 0; }
</style>
