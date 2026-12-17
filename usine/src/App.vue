<template>
  <ion-app>
    <ion-router-outlet />

    <!-- Services de l'usine (2026-12-12) : pas de service ouvert, ou service terminé en attente de confirmation -->
    <div v-if="ecranService" class="horloge-fausse service" :data-test="`service-${ecranService}`">
      <div class="boite">
        <template v-if="ecranService === 'ferme'">
          <div class="pastille orange grande"><ion-icon :icon="lockClosedOutline" /></div>
          <h2>Votre service n'est pas ouvert</h2>
          <p>
            Demandez au gestionnaire ou à l'administrateur d'ouvrir votre service sur le site.<br />
            Ensuite, touchez « Vérifier ».
          </p>
        </template>
        <template v-else>
          <div class="pastille vert grande"><ion-icon :icon="checkmarkDoneOutline" /></div>
          <h2>Service terminé</h2>
          <p data-test="fin-demandee">
            Vous avez terminé votre service<span v-if="heureFin"> à {{ heureFin }}</span>. Tout ce que vous avez fait
            est envoyé. Le gestionnaire doit maintenant confirmer la fermeture sur le site.
          </p>
          <ion-button
            expand="block"
            fill="outline"
            class="bouton-secondaire"
            :disabled="verification"
            data-test="annuler-fin"
            @click="annulerFin"
          >
            Annuler la fin de mon service
          </ion-button>
        </template>
        <ion-button
          expand="block"
          class="bouton-principal"
          :disabled="verification"
          data-test="verifier-service"
          @click="verifierService"
        >
          <ion-spinner v-if="verification" name="crescent" />
          <span v-else>Vérifier</span>
        </ion-button>
        <ion-button expand="block" fill="clear" color="medium" data-test="deconnexion-service" @click="deconnecter()">
          Se déconnecter
        </ion-button>
        <p v-if="erreurService" class="erreur" data-test="erreur-service">{{ erreurService }}</p>
        <p v-if="succesService" class="succes" data-test="succes-service">{{ succesService }}</p>
      </div>
    </div>

    <!-- Date, heure ou fuseau de la tablette faux pendant la session : rien ne peut être saisi (fonctionnalité 8) -->
    <div v-if="bloque" class="horloge-fausse" data-test="horloge-fausse">
      <div class="boite">
        <div class="pastille rouge grande"><ion-icon :icon="timeOutline" /></div>
        <h2>Réglez la date et l'heure</h2>
        <p data-test="message-horloge">{{ horloge.message }}</p>
        <p class="aide">
          Les opérations doivent porter la bonne date et la bonne heure.<br />
          Paramètres de la tablette → Date et heure → Réglage automatique.
        </p>
        <ion-button
          expand="block"
          class="bouton-principal"
          :disabled="verification"
          data-test="reverifier"
          @click="reverifier"
        >
          <ion-spinner v-if="verification" name="crescent" />
          <span v-else>J'ai réglé l'heure : vérifier</span>
        </ion-button>
        <p v-if="erreur" class="erreur">{{ erreur }}</p>
      </div>
    </div>
  </ion-app>
</template>

<script setup lang="ts">
import { IonApp, IonButton, IonIcon, IonRouterOutlet, IonSpinner } from '@ionic/vue';
import { checkmarkDoneOutline, lockClosedOutline, timeOutline } from 'ionicons/icons';
import { computed, onUnmounted, ref, watch } from 'vue';

import { deconnecter } from '@/services/auth';
import { confirmer } from '@/services/confirmer';
import { annulerFinService, blocage, etatService, rafraichirService } from '@/services/service';

import { horloge } from '@/services/horloge';
import { messageErreur } from '@/services/http';
import { session } from '@/services/session';
import { lireStock } from '@/services/stock';

const verification = ref(false);
const erreur = ref('');
const bloque = computed(() => horloge.fausse && Boolean(session.token));

// ── Services de l'usine ──
const erreurService = ref('');
const succesService = ref('');
const ecranService = computed(() => (session.token ? blocage() : null));
const heureFin = computed(() => {
  const d = etatService.service?.fin_demandee_le;
  return d ? new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
});

async function verifierService() {
  verification.value = true;
  erreurService.value = '';
  succesService.value = '';
  try {
    await rafraichirService();
    if (blocage() === 'ferme') erreurService.value = 'Votre service n’est toujours pas ouvert.';
    else if (blocage() === 'fin_demandee') erreurService.value = 'Le gestionnaire n’a pas encore confirmé la fermeture.';
  } catch (e) {
    erreurService.value = messageErreur(e);
  } finally {
    verification.value = false;
  }
}

async function annulerFin() {
  const ok = await confirmer(
    'Annuler la fin du service ?',
    'Vous pourrez de nouveau travailler. Il faudra toucher « Terminer mon service » à la fin.',
    'Annuler la fin',
  );
  if (!ok) return;
  verification.value = true;
  erreurService.value = '';
  try {
    succesService.value = await annulerFinService();
  } catch (e) {
    erreurService.value = messageErreur(e);
  } finally {
    verification.value = false;
  }
}

// Tant que l'écran est affiché : l'état est relu toutes les 30 secondes (service ouvert, fermeture confirmée)
let minuterie: ReturnType<typeof setInterval> | null = null;
watch(
  ecranService,
  (ecran) => {
    if (minuterie) clearInterval(minuterie);
    minuterie = ecran ? setInterval(() => rafraichirService().catch(() => undefined), 30000) : null;
    if (!ecran) erreurService.value = '';
  },
  { immediate: true },
);
onUnmounted(() => {
  if (minuterie) clearInterval(minuterie);
});

// N'importe quelle réponse du serveur revérifie l'horloge
async function reverifier() {
  verification.value = true;
  erreur.value = '';
  try {
    await lireStock();
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    verification.value = false;
  }
}
</script>

<style scoped>
.horloge-fausse {
  position: fixed;
  inset: 0;
  z-index: 30000;
  background: rgba(20, 33, 61, 0.92);
  display: grid;
  place-items: center;
  padding: 20px;
}
.boite {
  background: #fff;
  border-radius: 22px;
  padding: 28px 22px 22px;
  max-width: 420px;
  width: 100%;
  text-align: center;
}
.pastille.grande {
  width: 64px;
  height: 64px;
  font-size: 2rem;
  margin: 0 auto 12px;
  border-radius: 20px;
}
h2 {
  margin: 0 0 8px;
  font-weight: 800;
}
p {
  color: var(--bamti-texte);
  line-height: 1.45;
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.86rem;
}
.erreur {
  color: var(--ion-color-danger);
  font-size: 0.86rem;
}
.succes {
  color: var(--ion-color-success);
  font-size: 0.86rem;
}
.service {
  z-index: 29000;
}
</style>
