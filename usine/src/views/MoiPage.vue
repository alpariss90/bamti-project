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

      <!-- Services de l'usine (2026-12-12) : le service en cours et « Terminer mon service » -->
      <div v-if="monService" class="carte" data-test="mon-service">
        <div class="carte-titre">
          <ion-icon :icon="briefcaseOutline" />
          Mon service
        </div>
        <p class="service-depuis" data-test="service-depuis">
          En service depuis le {{ depuis }}
        </p>
        <div v-if="erreurService" class="message erreur" data-test="erreur-service">
          <ion-icon :icon="alertCircleOutline" />
          <span>{{ erreurService }}</span>
        </div>
        <ion-button
          expand="block"
          color="warning"
          class="bouton-principal"
          :disabled="finEnCours"
          data-test="terminer-service"
          @click="terminer"
        >
          <ion-spinner v-if="finEnCours" name="crescent" />
          <span v-else>Terminer mon service</span>
        </ion-button>
        <p class="aide">
          <ion-icon :icon="informationCircleOutline" />
          Demande Internet. Tout ce que vous avez fait part d'abord au serveur. Ensuite, vous ne pouvez plus rien
          saisir : le gestionnaire confirme la fermeture sur le site.
        </p>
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
  briefcaseOutline,
  checkmarkCircleOutline,
  informationCircleOutline,
  keyOutline,
  logOutOutline,
  shieldCheckmarkOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';

import EnTete from '@/components/EnTete.vue';
import { changerMotDePasse, deconnecter } from '@/services/auth';
import { confirmer } from '@/services/confirmer';
import { enAttente, envoyerFile } from '@/services/file';
import { messageErreur } from '@/services/http';
import { etatService, terminerService } from '@/services/service';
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

// ── Mon service (profil usine, règle en route) ──
const erreurService = ref('');
const finEnCours = ref(false);
const monService = computed(() =>
  etatService.soumis && etatService.idUser === session.user?.id && etatService.service?.statut === 'ouvert'
    ? etatService.service
    : null,
);
const depuis = computed(() =>
  monService.value
    ? new Date(monService.value.ouvert_le).toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).replace(' ', ' à ')
    : '',
);

async function terminer() {
  const ok = await confirmer(
    'Terminer mon service ?',
    'Tout ce que vous avez fait part au serveur. Ensuite, vous ne pourrez plus rien saisir. ' +
      'Prévenez le gestionnaire : il confirme la fermeture sur le site.',
    'Terminer',
  );
  if (!ok) return;
  erreurService.value = '';
  finEnCours.value = true;
  try {
    await terminerService(); // l'écran « Service terminé » s'affiche (App.vue)
  } catch (e) {
    erreurService.value = messageErreur(e);
  } finally {
    finEnCours.value = false;
  }
}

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
.service-depuis {
  margin: 0 2px 12px;
  font-weight: 600;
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
