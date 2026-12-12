<template>
  <ion-page>
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-menu-button /></ion-buttons>
        <ion-title>Ma journée</ion-title>
      </ion-toolbar>
    </ion-header>

    <ion-content class="ion-padding">
      <ion-refresher slot="fixed" @ionRefresh="tirerPourActualiser">
        <ion-refresher-content />
      </ion-refresher>

      <div class="top-row">
        <NetworkStatusBadge :is-online="isOnline" />
        <span class="maj" v-if="majTexte">Mis à jour {{ majTexte }}</span>
      </div>

      <!-- Journée précédente oubliée : à clôturer d'abord -->
      <ion-card v-if="etat?.journee_a_cloturer" color="danger" data-test="journee-oubliee">
        <ion-card-content>
          <p><strong>Votre journée du {{ dateFR(etat.journee_a_cloturer.date) }} n'est pas clôturée.</strong></p>
          <p>Clôturez-la avant de faire une nouvelle demande.</p>
          <ion-button expand="block" color="light" @click="allerCloturer(etat.journee_a_cloturer.date)">Clôturer cette journée</ion-button>
        </ion-card-content>
      </ion-card>

      <!-- Correction G1 : envois refusés qui attendent le gestionnaire, et alertes du jour (rejets) -->
      <ion-card v-if="refusees > 0" color="danger" data-test="envois-refuses">
        <ion-card-content>
          <p><strong>{{ refusees }} vente(s) ou versement(s) refusé(s)</strong> attend(ent) la décision du gestionnaire.</p>
          <p>Vous ne pourrez pas clôturer avant. Appelez le gestionnaire (voir « Liste des ventes » pour le motif).</p>
        </ion-card-content>
      </ion-card>
      <ion-card v-if="alertesDuJour.length" data-test="alertes">
        <ion-card-header><ion-card-subtitle>Mes alertes du jour</ion-card-subtitle></ion-card-header>
        <ion-card-content>
          <p v-for="a in alertesDuJour" :key="a.id" class="refus">{{ a.texte }}</p>
        </ion-card-content>
      </ion-card>

      <ion-card v-if="!etat">
        <ion-card-content>
          <p>État de la journée inconnu. Connectez-vous à Internet puis tirez l'écran vers le bas pour actualiser.</p>
        </ion-card-content>
      </ion-card>

      <template v-else>
        <!-- Journée clôturée : statut de la remise d'argent -->
        <ion-card v-if="etat.journee.statut !== 'ouverte'" data-test="journee-cloturee">
          <ion-card-header>
            <ion-card-subtitle>Journée du {{ dateFR(etat.date) }}</ion-card-subtitle>
            <ion-card-title>Journée clôturée</ion-card-title>
          </ion-card-header>
          <ion-card-content>
            <p>Vendu : <strong>{{ venduJour }}</strong> sachets — encaissé : <strong>{{ fmt(encaisseJour.total) }} F</strong></p>
            <div v-if="etat.remise" class="remise">
              <p>Remise de <strong>{{ fmt(etat.remise.montant_remis) }} F</strong> à <strong>{{ etat.remise.destinataire?.nom }}</strong> :
                <ion-badge :color="couleurRemise">{{ libelleRemise }}</ion-badge></p>
              <p v-if="etat.remise.statut === 'refusee'" class="refus">Motif du refus : {{ etat.remise.motif_refus }}</p>
              <ion-button v-if="etat.remise.statut === 'en_attente'" fill="outline" color="medium" :disabled="occupe" @click="annulerRemise">Annuler la remise</ion-button>
              <ion-button v-if="etat.argent_chez_moi && etat.remise.statut !== 'en_attente' && etat.remise.statut !== 'recue'"
                :disabled="occupe" @click="allerCloturer(etat.date, true)">Renvoyer l'argent</ion-button>
            </div>
            <p v-else>Rien à remettre aujourd'hui.</p>
          </ion-card-content>
        </ion-card>

        <!-- Journée ouverte. Plusieurs chargements par jour (2026-12-12) : la carte « Chargé » reste affichée dès qu'un
             chargement est fait (totaux de tous les chargements) ; en dessous, la demande en cours (en attente ou bon à
             présenter) ; puis le bouton « Faire une demande de sachets » quand une nouvelle demande est permise. -->
        <template v-else>
          <!-- Chargé : reste à vendre -->
          <ion-card v-if="charge" data-test="charge">
            <ion-card-header>
              <ion-card-subtitle>Chargé : {{ etat.charge }} sachets (+ {{ bonus }} de bonus)
                <ion-badge v-if="(etat.nb_charges ?? 0) > 1" color="primary" data-test="nb-charges">{{ etat.nb_charges }} chargements</ion-badge>
              </ion-card-subtitle>
              <ion-card-title class="reste">Reste à vendre : {{ decision.reste }} / {{ etat.charge }}</ion-card-title>
              <p v-if="reserveCommandes > 0" class="aide" data-test="reserve-commandes">En plus, {{ reserveCommandes }} sachet(s) réservé(s) pour vos commandes à livrer
                (<router-link to="/commandes">Commandes à livrer</router-link>).</p>
            </ion-card-header>
            <ion-card-content>
              <p>Vendu aujourd'hui : <strong>{{ venduJour }}</strong> sachets</p>
              <p>Argent encaissé : <strong>{{ fmt(encaisseJour.total) }} F</strong>
                <span v-if="encaisseJour.nonEnvoye > 0" class="aide"> (dont {{ fmt(encaisseJour.nonEnvoye) }} F pas encore envoyés)</span></p>
              <ion-button expand="block" color="warning" @click="allerCloturer(etat.date)">Clôturer ma journée</ion-button>
              <p class="aide">À faire une fois arrivé à l'usine : après la clôture, plus aucune vente aujourd'hui.</p>
            </ion-card-content>
          </ion-card>

          <!-- Demande envoyée, en attente de validation -->
          <ion-card v-if="etat.chargement?.statut === 'demandee'" data-test="demande-envoyee">
            <ion-card-header>
              <ion-card-subtitle>{{ charge ? 'Nouvelle demande' : 'Demande' }} en attente de validation</ion-card-subtitle>
              <ion-card-title>{{ etat.chargement.quantite_demandee }} sachets demandés</ion-card-title>
            </ion-card-header>
            <ion-card-content>
              <ion-item>
                <ion-input v-model.number="quantite" type="number" min="1" label="Nouvelle quantité" label-placement="stacked" />
              </ion-item>
              <ion-button :disabled="occupe" @click="modifierDemande">Modifier</ion-button>
              <ion-button color="medium" fill="outline" :disabled="occupe" @click="annulerDemande">Annuler la demande</ion-button>
            </ion-card-content>
          </ion-card>

          <!-- Demande validée : bon à présenter au magasin -->
          <ion-card v-else-if="etat.chargement?.statut === 'validee'" data-test="bon-a-presenter">
            <ion-card-header>
              <ion-card-subtitle>{{ charge ? 'Nouvelle demande validée' : 'Demande validée' }}</ion-card-subtitle>
              <ion-card-title>{{ etat.chargement.quantite }} sachets + {{ etat.chargement.bonus }} de bonus</ion-card-title>
            </ion-card-header>
            <ion-card-content>
              <p>Présentez ce bon au magasin pour charger vos sachets.</p>
              <div v-if="etat.bon" class="qr" v-html="etat.bon.qr_svg" />
              <p v-if="etat.bon" class="code">N° {{ etat.bon.code_affiche }}</p>
              <p v-else>L'usine valide votre chargement depuis la page « Revendeurs du jour ».</p>
            </ion-card-content>
          </ion-card>

          <!-- Nouvelle demande : bouton, puis formulaire au clic -->
          <ion-card v-else-if="demande.permise || etat.chargement?.statut === 'annulee'" data-test="pas-de-demande">
            <ion-card-content>
              <p v-if="etat.chargement?.statut === 'annulee'" class="refus">Demande annulée{{ etat.chargement.motif_annulation ? ` : ${etat.chargement.motif_annulation}` : '' }}.</p>
              <template v-if="demande.permise">
                <ion-button v-if="!formulaireDemande" expand="block" data-test="bouton-demande" @click="formulaireDemande = true">Faire une demande de sachets</ion-button>
                <template v-else>
                  <ion-item>
                    <ion-input v-model.number="quantite" type="number" min="1" label="Combien de sachets voulez-vous ?" label-placement="stacked" />
                  </ion-item>
                  <ion-button expand="block" :disabled="occupe" data-test="envoyer-demande" @click="envoyerDemande">Envoyer ma demande</ion-button>
                  <ion-button expand="block" fill="clear" color="medium" :disabled="occupe" @click="formulaireDemande = false">Fermer</ion-button>
                </template>
              </template>
              <p v-else-if="demande.motif" class="aide">{{ demande.motif }}</p>
            </ion-card-content>
          </ion-card>
        </template>
      </template>

      <!-- Mon compte -->
      <ion-card class="compte">
        <ion-card-header>
          <ion-card-subtitle>Mon compte</ion-card-subtitle>
          <ion-card-title>{{ authStore.state.user?.nom ?? '-' }}</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          <p><strong>Login :</strong> {{ authStore.state.user?.login ?? '-' }}</p>
          <p><strong>Téléphone :</strong> {{ authStore.state.user?.telephone ?? '-' }}</p>
          <p><strong>Gain par sachet :</strong> {{ authStore.state.user?.gain_par_sachet ?? 0 }}</p>
          <p><strong>Dernière synchro :</strong> {{ formattedSyncDate }}</p>
          <ion-button color="dark" fill="outline" @click="logout">Se déconnecter</ion-button>
        </ion-card-content>
      </ion-card>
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
  IonPage,
  IonRefresher,
  IonRefresherContent,
  IonTitle,
  IonToolbar,
  onIonViewWillEnter,
  onIonViewWillLeave,
} from '@ionic/vue';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import NetworkStatusBadge from '@/components/NetworkStatusBadge.vue';
import { useNetworkStatus } from '@/composables/useNetworkStatus';
import { authStore } from '@/stores/auth';
import { dataStore } from '@/stores/dataStore';
import { bonusTotal, estCharge, journeeStore } from '@/stores/journeeStore';
import { alertesStore } from '@/stores/alertesStore';
import { MESSAGE_SANS_CONNEXION } from '@/services/http';

const router = useRouter();
const { isOnline } = useNetworkStatus();
const etat = computed(() => journeeStore.state.etat);
const decision = computed(() => journeeStore.decisionVente(authStore.state.user?.id));
// Plusieurs chargements par jour : au moins un chargement fait, bonus de tous les chargements, nouvelle demande permise
const charge = computed(() => estCharge(etat.value));
const bonus = computed(() => bonusTotal(etat.value));
const demande = computed(() => journeeStore.decisionDemande(authStore.state.user?.id));
const formulaireDemande = ref(false);
// Sachets réservés par les commandes prises en charge (commandes livrées par les revendeurs)
const reserveCommandes = computed(() => journeeStore.reserveCommandes(authStore.state.user?.id));
// Vendu et encaissé calculés sur le téléphone : toujours à jour, même hors ligne
const venduJour = computed(() => journeeStore.venduDuJour(authStore.state.user?.id, etat.value?.date));
const encaisseJour = computed(() => journeeStore.encaisseDuJour(authStore.state.user?.id, etat.value?.date));
const quantite = ref<number | null>(null);
// Correction G1 : refus en attente de décision, alertes de rejet
const refusees = computed(() => dataStore.getRefuseesCount());
const alertesDuJour = computed(() => alertesStore.duJour());

// Rejets pas encore lus : affichés une fois, puis gardés dans « Mes alertes du jour »
function montrerAlertes(): void {
  const nonLues = alertesStore.nonLues();
  if (!nonLues.length) return;
  window.alert(nonLues.map((a) => a.texte).join('\n\n'));
  alertesStore.marquerLues();
}
const occupe = ref(false);
let minuterie: ReturnType<typeof setInterval> | null = null;

const fmt = (n: number) => new Intl.NumberFormat('fr-FR').format(n);
const dateFR = journeeStore.dateFR;

const majTexte = computed(() => {
  const m = journeeStore.state.majLe;
  return m ? `à ${new Date(m).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '';
});

const libelleRemise = computed(() => ({
  en_attente: 'En attente', recue: 'Reçue', refusee: 'Refusée', annulee: 'Annulée',
}[etat.value?.remise?.statut ?? 'en_attente']));
const couleurRemise = computed(() => ({
  en_attente: 'warning', recue: 'success', refusee: 'danger', annulee: 'medium',
}[etat.value?.remise?.statut ?? 'en_attente']));

const formattedSyncDate = computed(() => (
  authStore.state.lastSyncAt ? new Date(authStore.state.lastSyncAt).toLocaleString('fr-FR') : '-'
));

async function actualiser(): Promise<void> {
  if (!authStore.state.token || !isOnline.value) return;
  try {
    await journeeStore.rafraichir(authStore.state.token);
  } catch (_e) {
    // On garde le dernier état connu
  }
}

// Mise à jour régulière tant qu'on attend la validation ou le chargement
function surveiller(): void {
  if (minuterie) clearInterval(minuterie);
  minuterie = setInterval(() => {
    const s = etat.value?.chargement?.statut;
    if (s === 'demandee' || s === 'validee' || etat.value?.remise?.statut === 'en_attente') void actualiser();
  }, 60000);
}

async function executer(travail: (token: string) => Promise<unknown>): Promise<void> {
  if (!authStore.state.token) return;
  if (!isOnline.value) {
    window.alert('Connectez-vous à Internet pour cette action.');
    return;
  }
  occupe.value = true;
  try {
    await travail(authStore.state.token);
  } catch (error) {
    window.alert(error instanceof Error ? error.message : 'Erreur de communication avec le serveur.');
  } finally {
    occupe.value = false;
  }
}

const envoyerDemande = () => executer(async (token) => {
  await journeeStore.demander(token, Number(quantite.value));
  quantite.value = null;
  formulaireDemande.value = false;
});
const modifierDemande = () => executer((token) => journeeStore.modifierDemande(token, Number(quantite.value)));
const annulerDemande = () => {
  if (window.confirm('Annuler votre demande de sachets ?')) void executer((token) => journeeStore.annulerDemande(token));
};
const annulerRemise = () => {
  if (window.confirm('Annuler la remise d’argent ? L’argent restera chez vous.')) void executer((token) => journeeStore.annulerRemise(token));
};

function allerCloturer(date: string, renvoi = false): void {
  // Sans connexion, on bloque dès ici (la clôture et le renvoi se font avec le serveur)
  if (!navigator.onLine) {
    window.alert(`${MESSAGE_SANS_CONNEXION} ${renvoi ? 'Le renvoi de l’argent' : 'La clôture'} nécessite Internet.`);
    return;
  }
  router.push({ path: '/cloturer', query: { date, ...(renvoi ? { renvoi: '1' } : {}) } });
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
  await dataStore.hydrate();
  if (isOnline.value) {
    try {
      await authStore.refreshProfile();
      if (authStore.state.token) await dataStore.syncInitialData(authStore.state.token);
    } catch (_error) {
      // La session locale reste disponible si le serveur ne répond pas.
    }
  }
  await actualiser();
  // Demander la décision du gestionnaire sur les envois refusés (ils partent avec l'envoi habituel)
  if (isOnline.value && authStore.state.token && dataStore.getPendingCount() > 0) {
    await dataStore.syncPendingData(authStore.state.token, { exclureClientsSansVente: true }).catch(() => undefined);
  }
  alertesStore.hydrate(authStore.state.user?.id ?? null);
  montrerAlertes();
  surveiller();
});

onIonViewWillLeave(() => {
  if (minuterie) clearInterval(minuterie);
  minuterie = null;
});

async function logout(): Promise<void> {
  const avertissement = dataStore.avertissementDeconnexion();
  if (avertissement && !window.confirm(avertissement)) return;
  authStore.logout();
  await router.replace('/login');
}
</script>

<style scoped>
.top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.maj { font-size: 12px; color: var(--ion-color-medium); }
p { margin: 8px 0; color: inherit; }
.qr { width: 220px; max-width: 80%; margin: 12px auto; background: #fff; padding: 12px; }
.qr :deep(svg) { width: 100%; height: auto; display: block; }
.code { text-align: center; font-family: monospace; font-size: 22px; letter-spacing: 2px; font-weight: 700; }
.reste { font-size: 26px; }
.refus { color: var(--ion-color-danger); }
.aide { font-size: 12px; color: var(--ion-color-medium); }
.compte { margin-top: 24px; }
</style>
