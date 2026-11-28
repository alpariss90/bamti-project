<template>
  <ion-page>
    <en-tete titre="Scanner un bon" />
    <ion-content>
      <div class="bandeau">
        <h2>Lire un bon</h2>
        <p>Visez le QR imprimé sur le bon, ou tapez son numéro.</p>
      </div>

      <!-- Bouton caméra -->
      <div class="carte camera">
        <button type="button" class="rond" :disabled="!camera" data-test="ouvrir-camera" @click="ouvrirCamera">
          <span class="onde" />
          <span class="onde deux" />
          <ion-icon :icon="scanOutline" />
        </button>
        <h3>Scanner le QR du bon</h3>
        <p v-if="camera">La lampe peut être allumée pendant la lecture.</p>
        <p v-else class="sans-camera">Caméra disponible seulement sur le téléphone : tapez le numéro ci-dessous.</p>
      </div>

      <!-- Saisie manuelle -->
      <div class="carte">
        <div class="carte-titre">
          <ion-icon :icon="keypadOutline" />
          Saisie du numéro
        </div>
        <form @submit.prevent="validerSaisie">
          <ion-input
            v-model="saisie"
            class="champ numero"
            label="Numéro du bon (10 chiffres)"
            label-placement="floating"
            fill="outline"
            inputmode="numeric"
            placeholder="48210 93756"
            data-test="saisie-code"
          />
          <ion-button type="submit" expand="block" fill="outline" class="bouton-secondaire" data-test="valider-saisie">
            Valider le numéro
          </ion-button>
        </form>
      </div>

      <div v-if="erreur" class="marge">
        <div class="message erreur" data-test="erreur">
          <ion-icon :icon="alertCircleOutline" />
          <span>{{ erreur }}</span>
        </div>
      </div>
    </ion-content>

    <!-- Viseur : seul élément visible pendant la lecture (caméra derrière l'application) -->
    <div v-if="lectureEnCours" class="cadre-lecteur">
      <div class="haut-lecteur">
        <span class="titre-lecteur">Visez le QR du bon</span>
        <span class="aide-lecteur">La lecture est automatique</span>
      </div>
      <div class="viseur">
        <span class="coin hg" />
        <span class="coin hd" />
        <span class="coin bg" />
        <span class="coin bd" />
        <span class="ligne" />
      </div>
      <div v-if="avertissement" class="avertissement">
        <ion-icon :icon="warningOutline" />
        {{ avertissement }}
      </div>
      <div class="actions-lecteur">
        <button
          v-if="lampe"
          type="button"
          class="action"
          :class="{ allumee: lampeAllumee }"
          data-test="lampe"
          @click="lampeOnOff"
        >
          <ion-icon :icon="lampeAllumee ? flashlight : flashlightOutline" />
          <span>Lampe</span>
        </button>
        <button type="button" class="action fermer" data-test="annuler-lecture" @click="fermerCamera">
          <ion-icon :icon="closeOutline" />
          <span>Annuler</span>
        </button>
      </div>
    </div>
  </ion-page>
</template>

<script setup lang="ts">
import { IonButton, IonContent, IonIcon, IonInput, IonPage, onIonViewDidEnter, onIonViewWillLeave } from '@ionic/vue';
import {
  alertCircleOutline,
  closeOutline,
  flashlight,
  flashlightOutline,
  keypadOutline,
  scanOutline,
  warningOutline,
} from 'ionicons/icons';
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import { codeValide, normaliserCode } from '@/services/code';
import { messageErreur, sansReseau } from '@/services/http';
import {
  arreterLecture,
  basculerLampe,
  cameraDisponible,
  demarrerLecture,
  lampeDisponible,
} from '@/services/lecteurQR';
import { lireCode } from '@/services/tournees';

const camera = cameraDisponible();
const saisie = ref('');
const erreur = ref('');
const lectureEnCours = ref(false);
const lampe = ref(false);
const lampeAllumee = ref(false);
const avertissement = ref('');

const route = useRoute();
const router = useRouter();

// Numéro reconnu (caméra ou saisie) : bon → écran du bon ; feuille de tournée → écran de la tournée (Étape 3).
// Sans réseau (ou numéro inconnu), l'écran du bon prend le relais (copie du téléphone, message clair).
async function bonReconnu(code: string) {
  erreur.value = '';
  const type = sansReseau() ? 'bon' : await lireCode(code).catch(() => 'bon');
  router.push(type === 'tournee' ? `/onglets/revendeurs/tournee/${code}` : `/onglets/scanner/bon/${code}`);
}

function validerSaisie() {
  const code = normaliserCode(saisie.value);
  if (!codeValide(code)) {
    erreur.value = 'Le numéro du bon a 10 chiffres (ex. 48210 93756).';
    return;
  }
  saisie.value = '';
  bonReconnu(code);
}

async function ouvrirCamera() {
  erreur.value = '';
  avertissement.value = '';
  try {
    lampe.value = await lampeDisponible();
    lampeAllumee.value = false;
    lectureEnCours.value = true;
    await demarrerLecture(
      (code) => {
        lectureEnCours.value = false;
        bonReconnu(code);
      },
      () => {
        avertissement.value = 'Ce QR n’est pas un bon BAMTI.';
      },
    );
  } catch (e) {
    lectureEnCours.value = false;
    erreur.value = messageErreur(e);
  }
}

async function fermerCamera() {
  lectureEnCours.value = false;
  await arreterLecture();
}

async function lampeOnOff() {
  try {
    lampeAllumee.value = await basculerLampe();
  } catch {
    lampe.value = false;
  }
}

// On quitte l'onglet : la caméra s'éteint
onIonViewWillLeave(fermerCamera);

// « Scanner le bon suivant » (écran du bon) : la caméra s'ouvre tout de suite
onIonViewDidEnter(() => {
  if (route.query.camera !== '1') return;
  router.replace({ path: '/onglets/scanner' });
  if (camera) ouvrirCamera();
});
</script>

<style scoped>
.marge {
  margin: 0 16px;
}

/* ── Bouton caméra ── */
.camera {
  text-align: center;
  padding: 26px 18px 20px;
}
.rond {
  position: relative;
  width: 118px;
  height: 118px;
  border-radius: 50%;
  border: 0;
  background: var(--bamti-degrade);
  color: #fff;
  font-size: 3.2rem;
  display: grid;
  place-items: center;
  margin: 0 auto 14px;
  box-shadow: var(--bamti-ombre-forte);
  cursor: pointer;
  transition: transform 0.12s ease;
}
.rond:active {
  transform: scale(0.95);
}
.rond:disabled {
  filter: grayscale(0.7);
  opacity: 0.55;
}
.rond ion-icon {
  position: relative;
  z-index: 1;
}
.onde {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 2px solid rgba(10, 127, 201, 0.35);
  animation: onde 2.4s ease-out infinite;
}
.onde.deux {
  animation-delay: 1.2s;
}
.rond:disabled .onde {
  display: none;
}
@keyframes onde {
  from {
    transform: scale(1);
    opacity: 1;
  }
  to {
    transform: scale(1.45);
    opacity: 0;
  }
}
.camera h3 {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 700;
}
.camera p {
  margin: 6px 0 0;
  color: var(--bamti-texte-doux);
  font-size: 0.88rem;
}
.camera .sans-camera {
  color: var(--ion-color-warning-shade);
}
.numero {
  font-size: 1.15rem;
  font-weight: 600;
}

/* ── Viseur (caméra derrière l'application) ── */
.cadre-lecteur {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: calc(env(safe-area-inset-top) + 40px) 24px calc(env(safe-area-inset-bottom) + 40px);
  color: #fff;
}
.haut-lecteur {
  text-align: center;
  background: rgba(10, 20, 40, 0.55);
  backdrop-filter: blur(6px);
  padding: 10px 18px;
  border-radius: 16px;
}
.titre-lecteur {
  display: block;
  font-weight: 700;
  font-size: 1.1rem;
}
.aide-lecteur {
  font-size: 0.8rem;
  opacity: 0.8;
}
.viseur {
  position: relative;
  width: 72vw;
  max-width: 300px;
  aspect-ratio: 1;
  border-radius: 24px;
  box-shadow: 0 0 0 100vmax rgba(5, 15, 35, 0.55);
}
.coin {
  position: absolute;
  width: 46px;
  height: 46px;
  border: 5px solid var(--bamti-ciel);
  filter: drop-shadow(0 0 6px rgba(79, 195, 247, 0.8));
}
.coin.hg {
  top: -3px;
  left: -3px;
  border-right: 0;
  border-bottom: 0;
  border-top-left-radius: 24px;
}
.coin.hd {
  top: -3px;
  right: -3px;
  border-left: 0;
  border-bottom: 0;
  border-top-right-radius: 24px;
}
.coin.bg {
  bottom: -3px;
  left: -3px;
  border-right: 0;
  border-top: 0;
  border-bottom-left-radius: 24px;
}
.coin.bd {
  bottom: -3px;
  right: -3px;
  border-left: 0;
  border-top: 0;
  border-bottom-right-radius: 24px;
}
.ligne {
  position: absolute;
  left: 10%;
  right: 10%;
  height: 3px;
  border-radius: 3px;
  background: linear-gradient(90deg, transparent, var(--bamti-ciel), transparent);
  box-shadow: 0 0 12px var(--bamti-ciel);
  animation: balayage 2s ease-in-out infinite alternate;
}
@keyframes balayage {
  from {
    top: 12%;
  }
  to {
    top: 88%;
  }
}
.avertissement {
  display: flex;
  gap: 8px;
  align-items: center;
  background: rgba(232, 162, 12, 0.92);
  color: #1f1500;
  font-weight: 600;
  padding: 10px 16px;
  border-radius: 12px;
}
.actions-lecteur {
  display: flex;
  gap: 28px;
}
.action {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  background: none;
  border: 0;
  color: #fff;
  font-family: inherit;
  font-size: 0.85rem;
  font-weight: 600;
}
.action ion-icon {
  width: 30px;
  height: 30px;
  padding: 17px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(6px);
}
.action.allumee ion-icon {
  background: #ffd54f;
  color: #3a2c00;
}
.action.fermer ion-icon {
  background: rgba(220, 60, 70, 0.9);
}
</style>
