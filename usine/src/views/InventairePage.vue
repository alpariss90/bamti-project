<template>
  <ion-page>
    <en-tete titre="Inventaire" retour="/onglets/stock" />
    <ion-content>
      <!-- ── Résultat ── -->
      <ecran-reussite v-if="resultat" titre="Inventaire enregistré" :attention="resultat.ecart !== 0">
        <template v-if="dejaRecu">Cet inventaire avait déjà été reçu : rien n'a été compté en plus.</template>
        <template v-else-if="resultat.ecart === 0">Aucun écart : le stock compté est celui du logiciel.</template>
        <template v-else>
          Écart de <strong>{{ ecartTexte(resultat.ecart) }}</strong> sachets : le stock a été ajusté à
          <strong>{{ formaterNombre(resultat.stock_compte) }}</strong>.
        </template>
        <template #actions>
          <ion-button expand="block" class="bouton-principal" @click="router.replace('/onglets/stock')"
            >Retour au stock</ion-button
          >
        </template>
      </ecran-reussite>

      <template v-else>
        <div class="bandeau">
          <h2>Compter le stock</h2>
          <p>Comptez tous les sachets à l'usine, puis tapez le total.</p>
        </div>

        <div v-if="enSecours" class="marge">
          <div class="message attention" data-test="secours">
            <ion-icon :icon="alertCircleOutline" />
            <span>Vous saisissez en secours : normalement fait par l'usine.</span>
          </div>
        </div>

        <!-- ── Étape 1 : comptage à l'aveugle ── -->
        <div v-if="!verification" class="carte formulaire" data-test="etape-comptage">
          <div class="carte-titre">
            <span class="etape">1</span>
            Sachets comptés
          </div>
          <p class="aide">Le chiffre du logiciel n'est montré qu'après « Vérifier », pour un comptage honnête.</p>
          <compteur-quantite v-model="compte" :min="0" />
          <ion-input
            v-model="observation"
            class="champ"
            fill="outline"
            :maxlength="500"
            label="Observation (facultatif)"
            label-placement="floating"
            placeholder="ex. magasin + camion, compté par Ali et Moussa"
            data-test="observation"
          />
          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button expand="block" class="bouton-principal" :disabled="envoi" data-test="verifier" @click="verifier">
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Vérifier</span>
          </ion-button>
        </div>

        <!-- ── Étape 2 : écart, puis validation ── -->
        <div v-else class="carte formulaire" data-test="etape-ecart">
          <div class="carte-titre">
            <span class="etape">2</span>
            Écart avec le logiciel
          </div>
          <div class="comparaison">
            <div>
              <span class="valeur" data-test="compte">{{ formaterNombre(verification.stock_compte) }}</span>
              <span class="libelle">comptés</span>
            </div>
            <div>
              <span class="valeur" data-test="calcule">{{ formaterNombre(verification.stock_calcule) }}</span>
              <span class="libelle">selon le logiciel</span>
            </div>
          </div>
          <div class="ecart" :class="couleurEcart" data-test="ecart">
            <span class="ecart-valeur">{{ ecartTexte(verification.ecart) }}</span>
            <span class="ecart-libelle">{{ libelleEcart }}</span>
          </div>
          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button expand="block" class="bouton-principal" :disabled="envoi" data-test="valider" @click="valider">
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Valider l'inventaire</span>
          </ion-button>
          <ion-button
            expand="block"
            fill="clear"
            color="medium"
            :disabled="envoi"
            data-test="recompter"
            @click="recompter"
            >Recompter</ion-button
          >
        </div>
      </template>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Haptics, NotificationType } from '@capacitor/haptics';
import { IonButton, IonContent, IonIcon, IonInput, IonPage, IonSpinner, onIonViewWillEnter } from '@ionic/vue';
import { alertCircleOutline } from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EcranReussite from '@/components/EcranReussite.vue';
import EnTete from '@/components/EnTete.vue';
import { confirmer } from '@/services/confirmer';
import { ApiError, messageErreur } from '@/services/http';
import { ecartTexte, erreurComptage } from '@/services/regles';
import { session } from '@/services/session';
import { formaterNombre, validerInventaire, verifierInventaire, type Verification } from '@/services/stock';

const router = useRouter();
const compte = ref<number | null>(null);
const observation = ref('');
const verification = ref<Verification | null>(null);
const erreur = ref('');
const envoi = ref(false);
const resultat = ref<{ stock_compte: number; ecart: number } | null>(null);
const dejaRecu = ref(false);

const enSecours = computed(() => session.user?.profil === 'gestionnaire');
const couleurEcart = computed(() => {
  const e = verification.value?.ecart ?? 0;
  return e === 0 ? 'nul' : e > 0 ? 'positif' : 'negatif';
});
const libelleEcart = computed(() => {
  const e = verification.value?.ecart ?? 0;
  if (e === 0) return 'Aucun écart';
  return e > 0 ? 'sachets de plus que le logiciel' : 'sachets de moins que le logiciel';
});

async function verifier() {
  erreur.value = erreurComptage(compte.value) || '';
  if (erreur.value) return;
  envoi.value = true;
  try {
    verification.value = await verifierInventaire(Number(compte.value));
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

async function valider() {
  const v = verification.value;
  if (!v) return;
  erreur.value = '';
  if (
    v.ecart !== 0 &&
    !(await confirmer(
      'Confirmer l’inventaire',
      `Le stock sera ajusté de ${ecartTexte(v.ecart)} sachets (de ${formaterNombre(v.stock_calcule)} à ${formaterNombre(v.stock_compte)}). Valider ?`,
      'Valider',
    ))
  )
    return;
  envoi.value = true;
  try {
    const r = await validerInventaire(v, observation.value.trim());
    dejaRecu.value = r.deja_recu;
    resultat.value = { stock_compte: v.stock_compte, ecart: r.data.ecart ?? v.ecart };
    await Haptics.notification({
      type: v.ecart === 0 ? NotificationType.Success : NotificationType.Warning,
    }).catch(() => undefined);
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      // Le stock a bougé (retrait, production…) : on recompte, sans montrer l'ancien chiffre
      verification.value = null;
      compte.value = null;
    }
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function recompter() {
  verification.value = null;
  compte.value = null;
  erreur.value = '';
}

onIonViewWillEnter(() => {
  resultat.value = null;
  observation.value = '';
  recompter();
});
</script>

<style scoped>
.marge {
  margin: 0 16px 12px;
}
.formulaire {
  border: 2px solid rgba(46, 49, 146, 0.22);
}
.formulaire ion-input {
  margin: 14px 0 12px;
}
.etape {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--bamti-degrade);
  color: #fff;
  display: inline-grid;
  place-items: center;
  font-size: 0.8rem;
  font-weight: 800;
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.85rem;
  margin: 0 2px 14px;
}
.comparaison {
  display: grid;
  grid-template-columns: 1fr 1fr;
  text-align: center;
  margin-bottom: 14px;
}
.valeur {
  display: block;
  font-size: 1.5rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.libelle {
  font-size: 0.78rem;
  color: var(--bamti-texte-doux);
}
.ecart {
  border-radius: 16px;
  padding: 16px;
  text-align: center;
  margin-bottom: 14px;
}
.ecart-valeur {
  display: block;
  font-size: 2.4rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ecart-libelle {
  font-size: 0.88rem;
  font-weight: 600;
}
.ecart.nul {
  background: #effaf5;
  color: var(--ion-color-success);
}
.ecart.positif {
  background: #effaf5;
  color: var(--ion-color-success-shade);
}
.ecart.negatif {
  background: #fdf1f2;
  color: var(--ion-color-danger);
}
</style>
