<template>
  <ion-page>
    <en-tete titre="Sortie chauffeur" retour="/onglets/revendeurs?partie=sorties" />
    <ion-content>
      <div v-if="lecture" class="centre">
        <ion-spinner name="crescent" color="primary" />
        <p>Lecture du bon {{ formaterCode(code) }}…</p>
      </div>

      <!-- ── Réussite (chargement ou retour) ── -->
      <ecran-reussite v-else-if="fait" :titre="titreReussite">
        <p data-test="message-succes">{{ fait.message }}</p>
        <template #actions>
          <ion-button expand="block" class="bouton-principal" data-test="suivant" @click="scannerSuivant">
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner un autre bon
          </ion-button>
          <ion-button expand="block" fill="clear" data-test="vers-liste" @click="versListe"
            >Revenir aux sorties</ion-button
          >
        </template>
      </ecran-reussite>

      <template v-else-if="sortie">
        <div class="bandeau">
          <span class="etiquette" data-test="statut">{{ sortie.statut_libelle }}</span>
          <h2 data-test="chauffeur">{{ sortie.chauffeur }}</h2>
          <p>
            Véhicule {{ sortie.immatriculation }} · sortie n° {{ sortie.id }} · bon
            {{ sortie.code_affiche || formaterCode(code) }}
          </p>
        </div>

        <div class="carte">
          <div class="chiffres">
            <div>
              <span class="valeur" data-test="quantite">{{ sortie.quantite }}</span>
              <span class="libelle">{{ sortie.statut === 'autorisee' ? 'à charger' : 'chargés' }}</span>
            </div>
            <template v-if="sortie.ramene !== null">
              <div>
                <span class="valeur">{{ sortie.ramene }}</span>
                <span class="libelle">ramenés</span>
              </div>
              <div class="total">
                <span class="valeur" data-test="consomme">{{ sortie.consomme }}</span>
                <span class="libelle">consommés</span>
              </div>
            </template>
          </div>
        </div>

        <!-- ── Rien à faire : on dit pourquoi ── -->
        <div v-if="sortie.raison" class="marge">
          <div class="message attention" data-test="raison">
            <ion-icon :icon="banOutline" />
            <span>{{ sortie.raison }}</span>
          </div>
          <ion-button expand="block" class="bouton-principal" @click="scannerSuivant">Scanner un autre bon</ion-button>
          <ion-button expand="block" fill="clear" @click="versListe">Revenir aux sorties</ion-button>
        </div>

        <!-- ── Chargement (en totalité) ── -->
        <div v-else-if="sortie.a_charger" class="marge">
          <div class="message info">
            <ion-icon :icon="informationCircleOutline" />
            <span>Le chargement se fait en totalité : comptez les {{ sortie.quantite }} sachets avant de valider.</span>
          </div>
          <div v-if="!peutCharger" class="message info" data-test="consultation">
            <ion-icon :icon="eyeOutline" />
            <span>Consultation seule : le chargement est fait par l'usine.</span>
          </div>
          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button
            v-if="peutCharger"
            expand="block"
            class="bouton-principal"
            :disabled="envoi"
            data-test="charger"
            @click="demanderChargement"
          >
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Charger tout ({{ sortie.quantite }})</span>
          </ion-button>
          <ion-button expand="block" fill="clear" color="medium" :disabled="envoi" @click="versListe"
            >Annuler</ion-button
          >
        </div>

        <!-- ── Retour (sachets ramenés) ── -->
        <template v-else-if="sortie.retour_a_faire">
          <div v-if="!peutRetour" class="marge">
            <div class="message info" data-test="consultation">
              <ion-icon :icon="eyeOutline" />
              <span>Consultation seule : le retour est fait par l'usine.</span>
            </div>
          </div>
          <template v-else>
            <div class="carte">
              <div class="carte-titre">Sachets ramenés par le chauffeur</div>
              <compteur-quantite v-model="ramene" :min="0" :max="sortie.quantite" />
              <p class="aide" data-test="calcul">
                <template v-if="erreurSaisie">{{ erreurSaisie }}</template>
                <template v-else>Consommés en ville : {{ sortie.quantite - Number(ramene) }}</template>
              </p>
            </div>
            <div class="carte">
              <ion-textarea
                v-model="commentaire"
                class="champ"
                fill="outline"
                :auto-grow="true"
                :maxlength="500"
                label="Commentaire (facultatif)"
                label-placement="floating"
                data-test="commentaire"
              />
            </div>
            <div class="marge">
              <div v-if="erreur" class="message erreur" data-test="erreur-action">
                <ion-icon :icon="alertCircleOutline" />
                <span>{{ erreur }}</span>
              </div>
              <ion-button
                expand="block"
                class="bouton-principal"
                :disabled="envoi || !!erreurSaisie"
                data-test="valider-retour"
                @click="demanderRetour"
              >
                <ion-spinner v-if="envoi" name="crescent" />
                <span v-else>Enregistrer le retour</span>
              </ion-button>
            </div>
          </template>
        </template>
      </template>

      <!-- ── Erreur de lecture (pas une sortie, hors ligne…) ── -->
      <div v-else class="marge-haut">
        <div class="carte etat-vide">
          <div class="pastille grande rouge"><ion-icon :icon="alertCircleOutline" /></div>
          <h3>{{ formaterCode(code) }}</h3>
          <p data-test="erreur-lecture">{{ erreur }}</p>
          <ion-button expand="block" class="bouton-principal" @click="lire">Réessayer</ion-button>
          <ion-button expand="block" fill="clear" @click="scannerSuivant">Scanner un autre bon</ion-button>
        </div>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
// Sortie chauffeur (fonctionnalité 5) : chargement en totalité le jour de la sortie, puis retour (sachets ramenés).
// En ligne obligatoire. Règles : server/services/sortiesChauffeur.js.
import { Haptics, NotificationType } from '@capacitor/haptics';
import { IonButton, IonContent, IonIcon, IonPage, IonSpinner, IonTextarea, onIonViewWillEnter } from '@ionic/vue';
import { alertCircleOutline, banOutline, eyeOutline, informationCircleOutline, scanOutline } from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EcranReussite from '@/components/EcranReussite.vue';
import EnTete from '@/components/EnTete.vue';
import { nouvelUuid } from '@/services/bons';
import { formaterCode } from '@/services/code';
import { confirmer } from '@/services/confirmer';
import { messageErreur } from '@/services/http';
import { aLeDroit } from '@/services/session';
import {
  chargerSortie,
  erreurRamene,
  lireSortie,
  listeSorties,
  retourSortie,
  type ReponseSortie,
  type Sortie,
} from '@/services/sorties';

const route = useRoute();
const router = useRouter();
const code = computed(() => String(route.params.code || ''));

const lecture = ref(false);
const sortie = ref<Sortie | null>(null);
const erreur = ref('');
const envoi = ref(false);
const fait = ref<ReponseSortie | null>(null);
const ramene = ref<number | null>(null);
const commentaire = ref('');
// Un double appui garde le même numéro d'opération : jamais deux sorties de stock
let uuidEnCours = '';

const peutCharger = computed(() => aLeDroit('sorties.charger'));
const peutRetour = computed(() => aLeDroit('sorties.retour'));
const erreurSaisie = computed(() => (sortie.value ? erreurRamene(ramene.value, sortie.value.quantite) : null));
const titreReussite = computed(() =>
  fait.value && fait.value.data.statut === 'chargee'
    ? `${fait.value.data.quantite} sachets chargés`
    : 'Retour enregistré',
);

async function lire() {
  lecture.value = true;
  erreur.value = '';
  sortie.value = null;
  try {
    sortie.value = await lireSortie(code.value);
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    lecture.value = false;
  }
}

async function terminer(r: ReponseSortie) {
  fait.value = r;
  await Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
  listeSorties().catch(() => undefined); // met à jour le compteur de l'onglet
}

async function demanderChargement() {
  const s = sortie.value;
  if (!s) return;
  erreur.value = '';
  const ok = await confirmer(
    'Confirmer le chargement',
    `Charger ${s.quantite} sachets pour ${s.chauffeur} (${s.immatriculation}) ?`,
    'Charger',
  );
  if (!ok) return;
  envoi.value = true;
  try {
    await terminer(await chargerSortie(code.value, uuidEnCours));
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

async function demanderRetour() {
  const s = sortie.value;
  if (!s || erreurSaisie.value) return;
  erreur.value = '';
  const n = Number(ramene.value);
  const ok = await confirmer(
    'Confirmer le retour',
    `${s.chauffeur} ramène ${n} sachet(s) : ${s.quantite - n} consommé(s) en ville. Le retour ne se modifie plus.`,
    'Enregistrer',
  );
  if (!ok) return;
  envoi.value = true;
  try {
    await terminer(await retourSortie(code.value, n, commentaire.value.trim(), uuidEnCours));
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
  router.replace({ path: '/onglets/revendeurs', query: { partie: 'sorties' } });
}

onIonViewWillEnter(() => {
  fait.value = null;
  ramene.value = null;
  commentaire.value = '';
  uuidEnCours = nouvelUuid();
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
.bandeau h2 {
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
.chiffres .total .valeur {
  color: var(--bamti-bleu);
  font-size: 2.1rem;
}
.aide {
  margin: 10px 0 0;
  color: var(--bamti-texte-doux);
  text-align: center;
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
</style>
