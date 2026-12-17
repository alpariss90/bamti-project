<template>
  <ion-page>
    <en-tete titre="Production" retour="/onglets/stock" />
    <ion-content>
      <ecran-reussite v-if="reussite" :titre="reussite">
        <template v-if="gardeSurTelephone"
          >Pas de réseau : enregistrée sur le téléphone, elle sera envoyée automatiquement.</template
        >
        <template v-else-if="dejaRecu">Cette production avait déjà été reçue : rien n'a été compté en plus.</template>
        <template v-else>Le stock de l'usine a augmenté.</template>
        <template #actions>
          <ion-button expand="block" class="bouton-principal" data-test="autre" @click="nouvelleSaisie">
            <ion-icon slot="start" :icon="addOutline" />
            Saisir une autre production
          </ion-button>
          <ion-button expand="block" fill="clear" @click="router.replace('/onglets/stock')">Retour au stock</ion-button>
        </template>
      </ecran-reussite>

      <template v-else>
        <div class="bandeau">
          <h2>Nouvelle production</h2>
          <p>Sachets sortis des machines et mis en stock.</p>
        </div>

        <div v-if="enSecours" class="marge">
          <div class="message attention" data-test="secours">
            <ion-icon :icon="alertCircleOutline" />
            <span>Vous saisissez en secours : normalement fait par l'usine.</span>
          </div>
        </div>

        <div class="carte formulaire" data-test="form-production">
          <div class="carte-titre">
            <ion-icon :icon="addCircleOutline" />
            Quantité produite
          </div>
          <compteur-quantite v-model="quantite" />

          <span class="sous-titre">Date de production</span>
          <div class="choix">
            <button
              type="button"
              class="option"
              :class="{ choisi: jour === 'aujourdhui' }"
              data-test="jour-aujourdhui"
              @click="jour = 'aujourdhui'"
            >
              Aujourd'hui
            </button>
            <button
              type="button"
              class="option"
              :class="{ choisi: jour === 'hier' }"
              data-test="jour-hier"
              @click="jour = 'hier'"
            >
              Hier (travail de nuit)
            </button>
          </div>
          <p class="aide">Pour une date plus ancienne, passez par le web.</p>

          <ion-input
            v-model="observation"
            class="champ"
            fill="outline"
            :maxlength="500"
            label="Observation (facultatif)"
            label-placement="floating"
            placeholder="ex. machine 2, équipe du matin"
            data-test="observation"
          />

          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button
            expand="block"
            class="bouton-principal"
            :disabled="envoi"
            data-test="enregistrer"
            @click="enregistrer"
          >
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Enregistrer {{ quantite ? formaterNombre(quantite) : 0 }} sachets</span>
          </ion-button>
        </div>

        <!-- Productions du jour -->
        <div class="carte" data-test="productions-du-jour">
          <div class="carte-titre">
            <ion-icon :icon="listOutline" />
            Production d'aujourd'hui
            <span class="total" data-test="total">{{ liste ? formaterNombre(liste.total) : '—' }}</span>
          </div>
          <div v-if="erreurListe" class="message erreur">
            <ion-icon :icon="cloudOfflineOutline" />
            <span>{{ erreurListe }}</span>
          </div>
          <p v-else-if="liste && !liste.data.length" class="aide">Aucune production saisie aujourd'hui.</p>
          <ul v-else-if="liste" class="lignes">
            <li v-for="p in liste.data" :key="p.id">
              <div>
                <span class="ligne1">{{ formaterNombre(p.quantite) }} sachets</span>
                <span class="ligne2">
                  {{ heure(p.heure) }}<template v-if="p.par"> · {{ p.par }}</template
                  ><template v-if="p.observation"> · {{ p.observation }}</template>
                </span>
              </div>
            </li>
          </ul>
        </div>
      </template>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Haptics, NotificationType } from '@capacitor/haptics';
import { IonButton, IonContent, IonIcon, IonInput, IonPage, IonSpinner, onIonViewWillEnter } from '@ionic/vue';
import { addCircleOutline, addOutline, alertCircleOutline, cloudOfflineOutline, listOutline } from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EcranReussite from '@/components/EcranReussite.vue';
import EnTete from '@/components/EnTete.vue';
import { nouvelUuid } from '@/services/bons';
import { confirmer } from '@/services/confirmer';
import { messageErreur } from '@/services/http';
import { dateProduction, erreurNombre, heure } from '@/services/regles';
import { session } from '@/services/session';
import {
  formaterNombre,
  produireOuGarder,
  productionsDuJour,
  type ListeDuJour,
  type Production,
} from '@/services/stock';

const router = useRouter();
const quantite = ref<number | null>(null);
const jour = ref<'aujourdhui' | 'hier'>('aujourdhui');
const observation = ref('');
const erreur = ref('');
const envoi = ref(false);
const reussite = ref('');
const dejaRecu = ref(false);
const gardeSurTelephone = ref(false); // pas de réseau : gardée sur le téléphone
const liste = ref<ListeDuJour<Production> | null>(null);
const erreurListe = ref('');
// Un numéro par saisie : gardé si l'envoi échoue (réessayer ne compte pas deux fois), renouvelé après réussite
let uuid = nouvelUuid();

const enSecours = computed(() => session.user?.profil === 'gestionnaire');

async function chargerListe() {
  erreurListe.value = '';
  try {
    liste.value = await productionsDuJour();
  } catch (e) {
    erreurListe.value = messageErreur(e);
  }
}

async function enregistrer() {
  erreur.value = erreurNombre(quantite.value) || '';
  if (erreur.value) return;
  const q = Number(quantite.value);
  const quand = jour.value === 'hier' ? 'hier' : "aujourd'hui";
  if (
    !(await confirmer(
      'Confirmer la production',
      `Enregistrer ${formaterNombre(q)} sachets produits ${quand} ?`,
      'Enregistrer',
    ))
  )
    return;
  envoi.value = true;
  try {
    const r = await produireOuGarder({
      uuid,
      quantite: q,
      date_production: dateProduction(jour.value),
      observation: observation.value.trim(),
    });
    dejaRecu.value = r.deja_recu;
    gardeSurTelephone.value = r.local;
    reussite.value = `${formaterNombre(q)} sachets enregistrés`;
    uuid = nouvelUuid();
    await Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function nouvelleSaisie() {
  reussite.value = '';
  quantite.value = null;
  observation.value = '';
  jour.value = 'aujourdhui';
  erreur.value = '';
  chargerListe();
}

onIonViewWillEnter(nouvelleSaisie);
</script>

<style scoped>
.marge {
  margin: 0 16px 12px;
}
.formulaire {
  border: 2px solid rgba(10, 127, 201, 0.25);
}
.formulaire ion-input {
  margin-bottom: 12px;
}
.sous-titre {
  display: block;
  font-weight: 700;
  font-size: 0.9rem;
  margin: 16px 0 8px;
}
.choix {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.option {
  border: 1.5px solid var(--bamti-bord);
  background: #f7f9fc;
  border-radius: 14px;
  padding: 12px 8px;
  font-family: inherit;
  font-size: 0.92rem;
  color: var(--bamti-texte);
}
.option.choisi {
  border-color: var(--bamti-bleu);
  background: rgba(10, 127, 201, 0.1);
  color: var(--bamti-bleu-fonce);
  font-weight: 700;
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.85rem;
  margin: 8px 2px 12px;
}
.total {
  margin-left: auto;
  font-size: 1.05rem;
  font-weight: 800;
  color: var(--ion-color-success);
  text-transform: none;
  letter-spacing: 0;
}
.lignes {
  list-style: none;
  margin: 0;
  padding: 0;
}
.lignes li {
  padding: 10px 0;
  border-bottom: 1px solid var(--bamti-bord);
}
.lignes li:last-child {
  border-bottom: 0;
}
.ligne1 {
  display: block;
  font-weight: 700;
}
.ligne2 {
  font-size: 0.82rem;
  color: var(--bamti-texte-doux);
}
</style>
