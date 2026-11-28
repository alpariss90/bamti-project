<template>
  <ion-page>
    <en-tete titre="Chargement revendeur" retour="/onglets/revendeurs" />
    <ion-content>
      <div v-if="lecture" class="centre">
        <ion-spinner name="crescent" color="primary" />
        <p>Lecture du bon {{ formaterCode(code) }}…</p>
      </div>

      <!-- ── Réussite ── -->
      <div v-else-if="fait" class="marge-haut" data-test="succes">
        <div class="carte succes">
          <div class="coche"><ion-icon :icon="checkmarkOutline" /></div>
          <h2>{{ fait.total }} sachets chargés</h2>
          <p>
            <strong>{{ fait.revendeur }}</strong><br />
            {{ fait.quantite }} + {{ fait.bonus }} de bonus · bon {{ formaterCode(code) }}
          </p>
          <ion-button expand="block" class="bouton-principal" data-test="suivant" @click="scannerSuivant">
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner le bon suivant
          </ion-button>
          <ion-button expand="block" fill="clear" data-test="vers-liste" @click="versListe"
            >Revenir à la liste</ion-button
          >
        </div>
      </div>

      <!-- ── Chargement à faire ── -->
      <template v-else-if="aCharger">
        <div class="bandeau bandeau-charge">
          <span class="etiquette">À charger</span>
          <h2 data-test="revendeur">{{ aCharger.revendeur }}</h2>
          <p>Bon {{ aCharger.code_affiche || formaterCode(code) }}</p>
        </div>

        <div class="carte">
          <div class="chiffres">
            <div>
              <span class="valeur">{{ aCharger.quantite }}</span>
              <span class="libelle">sachets</span>
            </div>
            <div class="plus">+</div>
            <div>
              <span class="valeur">{{ aCharger.bonus }}</span>
              <span class="libelle">bonus</span>
            </div>
            <div class="plus">=</div>
            <div class="total">
              <span class="valeur" data-test="total">{{ aCharger.total }}</span>
              <span class="libelle">à remettre</span>
            </div>
          </div>
        </div>

        <div class="marge">
          <div class="message info">
            <ion-icon :icon="informationCircleOutline" />
            <span>Le chargement se fait en totalité : comptez les {{ aCharger.total }} sachets avant de valider.</span>
          </div>
          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button
            expand="block"
            class="bouton-principal"
            :disabled="envoi"
            data-test="charger"
            @click="demanderChargement"
          >
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Charger {{ aCharger.total }} sachets</span>
          </ion-button>
          <ion-button expand="block" fill="clear" color="medium" :disabled="envoi" @click="versListe"
            >Annuler</ion-button
          >
        </div>
      </template>

      <!-- ── Pas à charger / erreur ── -->
      <div v-else class="marge-haut">
        <div class="carte etat-vide">
          <div class="pastille grande" :class="raison ? 'orange' : 'rouge'">
            <ion-icon :icon="raison ? banOutline : alertCircleOutline" />
          </div>
          <h3>{{ beneficiaire || formaterCode(code) }}</h3>
          <p data-test="raison">{{ raison || erreur }}</p>
          <ion-button v-if="!raison" expand="block" class="bouton-principal" @click="lire">Réessayer</ion-button>
          <ion-button
            expand="block"
            :fill="raison ? 'solid' : 'clear'"
            :class="{ 'bouton-principal': raison }"
            @click="scannerSuivant"
            >Scanner un autre bon</ion-button
          >
          <ion-button expand="block" fill="clear" @click="versListe">Revenir à la liste</ion-button>
        </div>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Haptics, NotificationType } from '@capacitor/haptics';
import { alertController, IonButton, IonContent, IonIcon, IonPage, IonSpinner, onIonViewWillEnter } from '@ionic/vue';
import {
  alertCircleOutline,
  banOutline,
  checkmarkOutline,
  informationCircleOutline,
  scanOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import { lireBon } from '@/services/bons';
import { formaterCode } from '@/services/code';
import { messageErreur } from '@/services/http';
import { raisonPasACharger } from '@/services/regles';
import { chargerBon, listeDuJour, type ACharger, type Chargement } from '@/services/revendeurs';

const route = useRoute();
const router = useRouter();
const code = computed(() => String(route.params.code || ''));

const lecture = ref(false);
const aCharger = ref<ACharger | null>(null);
const raison = ref('');
const beneficiaire = ref('');
const erreur = ref('');
const envoi = ref(false);
const fait = ref<Chargement | null>(null);

// Le bon est-il dans les « À charger » du jour ? Sinon on dit pourquoi (déjà chargé, pas validé…)
async function lire() {
  lecture.value = true;
  erreur.value = '';
  raison.value = '';
  beneficiaire.value = '';
  aCharger.value = null;
  try {
    const liste = await listeDuJour();
    aCharger.value = liste.a_charger.find((c) => c.code === code.value) || null;
    if (!aCharger.value) {
      const bon = await lireBon(code.value);
      beneficiaire.value = bon.beneficiaire || '';
      raison.value = raisonPasACharger(bon);
    }
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    lecture.value = false;
  }
}

async function demanderChargement() {
  const c = aCharger.value;
  if (!c) return;
  erreur.value = '';
  const alerte = await alertController.create({
    header: 'Confirmer le chargement',
    message: `Charger ${c.total} sachets (${c.quantite} + ${c.bonus} de bonus) pour ${c.revendeur} ?`,
    buttons: [
      { text: 'Annuler', role: 'cancel' },
      { text: 'Charger', role: 'confirm' },
    ],
  });
  await alerte.present();
  const { role } = await alerte.onDidDismiss();
  if (role !== 'confirm') return;
  envoi.value = true;
  try {
    const r = await chargerBon(code.value);
    fait.value = r.data;
    await Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
    listeDuJour().catch(() => undefined); // met à jour le compteur de l'onglet
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function scannerSuivant() {
  router.replace({ path: '/onglets/scanner', query: { camera: '1' } });
}

function versListe() {
  router.replace('/onglets/revendeurs');
}

onIonViewWillEnter(() => {
  fait.value = null;
  lire();
});
</script>

<style scoped>
.centre {
  display: grid;
  place-items: center;
  gap: 12px;
  padding: 80px 24px;
  color: var(--bamti-texte-doux);
}
.marge {
  margin: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.marge-haut {
  padding-top: 20px;
}
.etiquette {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 800;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  background: #fff;
  color: var(--bamti-bleu);
}
.bandeau-charge h2 {
  margin-top: 8px;
}
.chiffres {
  display: flex;
  align-items: center;
  justify-content: space-around;
  text-align: center;
}
.chiffres .valeur {
  display: block;
  font-size: 1.6rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.chiffres .libelle {
  font-size: 0.78rem;
  color: var(--bamti-texte-doux);
}
.chiffres .plus {
  font-size: 1.3rem;
  font-weight: 700;
  color: var(--bamti-texte-doux);
}
.chiffres .total .valeur {
  color: var(--bamti-bleu);
  font-size: 2.1rem;
}
.etat-vide {
  text-align: center;
}
.etat-vide h3 {
  margin: 0;
  font-size: 1.25rem;
}
.etat-vide p {
  color: var(--bamti-texte-doux);
  line-height: 1.45;
}
.pastille.grande {
  width: 64px;
  height: 64px;
  font-size: 2rem;
  margin: 0 auto 10px;
  border-radius: 20px;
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
.succes h2 {
  margin: 0 0 6px;
  font-size: 1.45rem;
  font-weight: 800;
}
.succes p {
  color: var(--bamti-texte-doux);
  line-height: 1.5;
  margin: 0 0 20px;
}
</style>
