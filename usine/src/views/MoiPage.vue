<template>
  <ion-page>
    <en-tete titre="Mon compte" />
    <ion-content>
      <div class="bandeau profil">
        <div class="avatar">{{ initiales }}</div>
        <div>
          <h2 data-test="nom">{{ session.user?.nom }}</h2>
          <p>
            <span class="badge">{{ libelleProfil }}</span>
            {{ session.user?.login }}
          </p>
        </div>
      </div>

      <div class="carte session-info">
        <div class="pastille bleu"><ion-icon :icon="shieldCheckmarkOutline" /></div>
        <div>
          <span class="titre">Session ouverte</span>
          <span class="texte">Jusqu'au {{ finSession }}</span>
        </div>
      </div>

      <div class="carte">
        <div class="carte-titre">
          <ion-icon :icon="keyOutline" />
          Changer mon mot de passe
        </div>
        <form @submit.prevent="changer">
          <ion-input
            v-model="actuel"
            class="champ"
            type="password"
            fill="outline"
            label="Mot de passe actuel"
            label-placement="floating"
            data-test="actuel"
          >
            <ion-input-password-toggle slot="end" />
          </ion-input>
          <ion-input
            v-model="nouveau"
            class="champ"
            type="password"
            fill="outline"
            label="Nouveau mot de passe"
            label-placement="floating"
            helper-text="Au moins 4 caractères"
            data-test="nouveau"
          >
            <ion-input-password-toggle slot="end" />
          </ion-input>
          <ion-input
            v-model="confirmation"
            class="champ"
            type="password"
            fill="outline"
            label="Nouveau mot de passe (encore)"
            label-placement="floating"
            data-test="confirmation"
          >
            <ion-input-password-toggle slot="end" />
          </ion-input>

          <div v-if="erreur" class="message erreur" data-test="erreur">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <div v-if="succes" class="message succes" data-test="succes">
            <ion-icon :icon="checkmarkCircleOutline" />
            <span>{{ succes }}</span>
          </div>

          <ion-button type="submit" expand="block" class="bouton-principal" :disabled="enCours" data-test="changer">
            <ion-spinner v-if="enCours" name="crescent" />
            <span v-else>Changer le mot de passe</span>
          </ion-button>
          <p class="aide">
            <ion-icon :icon="informationCircleOutline" />
            Demande Internet. Le nouveau mot de passe vaut aussi pour le web.
          </p>
        </form>
      </div>

      <div class="marge">
        <ion-button
          expand="block"
          color="danger"
          fill="outline"
          class="bouton-secondaire"
          data-test="deconnexion"
          @click="seDeconnecter"
        >
          <ion-icon slot="start" :icon="logOutOutline" />
          Se déconnecter
        </ion-button>
        <p class="version">BAMTI Usine · version {{ version }}</p>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  alertController,
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonInputPasswordToggle,
  IonPage,
  IonSpinner,
} from '@ionic/vue';
import {
  alertCircleOutline,
  checkmarkCircleOutline,
  informationCircleOutline,
  keyOutline,
  logOutOutline,
  shieldCheckmarkOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';

import EnTete from '@/components/EnTete.vue';
import { changerMotDePasse, deconnecter } from '@/services/auth';
import { enAttente, envoyerFile } from '@/services/file';
import { messageErreur } from '@/services/http';
import { session } from '@/services/session';

const version = '1.0.0';
const actuel = ref('');
const nouveau = ref('');
const confirmation = ref('');
const erreur = ref('');
const succes = ref('');
const enCours = ref(false);

const initiales = computed(() => {
  const nom = session.user?.nom || session.user?.login || '?';
  return nom
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((m) => m[0].toUpperCase())
    .join('');
});
const libelleProfil = computed(() => (session.user?.profil === 'gestionnaire' ? 'Gestionnaire' : 'Usine'));
const finSession = computed(() =>
  session.expireLe ? new Date(session.expireLe).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '',
);

async function changer() {
  erreur.value = '';
  succes.value = '';
  enCours.value = true;
  try {
    succes.value = await changerMotDePasse(actuel.value, nouveau.value, confirmation.value);
    actuel.value = '';
    nouveau.value = '';
    confirmation.value = '';
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    enCours.value = false;
  }
}

// Toujours possible (pause…), même avec des opérations en attente : elles partiront au retour du réseau, à votre nom
async function seDeconnecter() {
  await envoyerFile().catch(() => undefined);
  const reste = enAttente(session.user?.id).length;
  const message = reste
    ? `${reste} opération${reste > 1 ? 's resteront' : ' restera'} sur la tablette et partir${reste > 1 ? 'ont' : 'a'} ` +
      'automatiquement à votre nom dès que le réseau revient. Il faudra Internet pour vous reconnecter.'
    : 'Il faudra Internet pour vous reconnecter.';
  const alerte = await alertController.create({
    header: 'Se déconnecter ?',
    message,
    buttons: [
      { text: 'Annuler', role: 'cancel' },
      { text: 'Se déconnecter', role: 'confirm', handler: () => deconnecter() },
    ],
  });
  await alerte.present();
}
</script>

<style scoped>
.profil {
  display: flex;
  gap: 16px;
  align-items: center;
}
.avatar {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: #fff;
  color: var(--bamti-indigo);
  display: grid;
  place-items: center;
  font-size: 1.5rem;
  font-weight: 800;
  flex-shrink: 0;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18);
}
.badge {
  display: inline-block;
  background: rgba(255, 255, 255, 0.22);
  border-radius: 999px;
  padding: 2px 10px;
  margin-right: 6px;
  font-size: 0.78rem;
  font-weight: 700;
}
.session-info {
  display: flex;
  gap: 14px;
  align-items: center;
}
.session-info .titre {
  display: block;
  font-weight: 700;
}
.session-info .texte {
  font-size: 0.88rem;
  color: var(--bamti-texte-doux);
}
.aide {
  display: flex;
  gap: 8px;
  color: var(--bamti-texte-doux);
  font-size: 0.82rem;
  margin: 12px 2px 0;
}
.aide ion-icon {
  flex-shrink: 0;
  font-size: 1rem;
}
.marge {
  margin: 0 16px 24px;
}
.version {
  text-align: center;
  color: #a0acbd;
  font-size: 0.75rem;
  margin-top: 14px;
}
</style>
