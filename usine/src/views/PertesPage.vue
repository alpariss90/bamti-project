<template>
  <ion-page>
    <en-tete titre="Pertes" retour="/onglets/stock" />
    <ion-content>
      <ecran-reussite v-if="reussite" :titre="reussite">
        <template v-if="gardeSurTelephone"
          >Pas de réseau : enregistrée sur le téléphone, elle sera envoyée automatiquement.</template
        >
        <template v-else-if="dejaRecu">Cette perte avait déjà été reçue : rien n'a été compté en plus.</template>
        <template v-else>Les sachets sont sortis du stock.</template>
        <template #actions>
          <ion-button expand="block" class="bouton-principal" data-test="autre" @click="nouvelleSaisie">
            <ion-icon slot="start" :icon="addOutline" />
            Déclarer une autre perte
          </ion-button>
          <ion-button expand="block" fill="clear" @click="router.replace('/onglets/stock')">Retour au stock</ion-button>
        </template>
      </ecran-reussite>

      <template v-else>
        <div class="bandeau">
          <h2>Déclarer une perte</h2>
          <p>Sachets percés, mal soudés, eau trouble, casse…</p>
        </div>

        <div v-if="enSecours" class="marge">
          <div class="message attention" data-test="secours">
            <ion-icon :icon="alertCircleOutline" />
            <span>Vous saisissez en secours : normalement fait par l'usine.</span>
          </div>
        </div>

        <div class="carte formulaire" data-test="form-perte">
          <div class="carte-titre">
            <ion-icon :icon="trashOutline" />
            Sachets perdus
          </div>
          <compteur-quantite v-model="quantite" />

          <span class="sous-titre">Motif</span>
          <div class="motifs">
            <button
              v-for="m in MOTIFS_PERTE"
              :key="m"
              type="button"
              class="motif"
              :class="{ choisi: choix === m }"
              :data-test="`motif-${m}`"
              @click="choix = m"
            >
              {{ m === 'Autre' ? 'Autre (préciser)' : m }}
            </button>
          </div>
          <ion-input
            v-if="choix === 'Autre'"
            v-model="precision"
            class="champ"
            fill="outline"
            :maxlength="200"
            label="Précisez le motif"
            label-placement="floating"
            data-test="precision"
          />

          <div v-if="erreur" class="message erreur" data-test="erreur-action">
            <ion-icon :icon="alertCircleOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button
            expand="block"
            class="bouton-principal danger"
            :disabled="envoi"
            data-test="enregistrer"
            @click="enregistrer"
          >
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Déclarer {{ quantite ? formaterNombre(quantite) : 0 }} sachets perdus</span>
          </ion-button>
          <p class="aide">Une erreur ? L'annulation d'une perte se fait sur le web, par l'admin.</p>
        </div>

        <!-- Pertes du jour -->
        <div class="carte" data-test="pertes-du-jour">
          <div class="carte-titre">
            <ion-icon :icon="listOutline" />
            Pertes d'aujourd'hui
            <span class="total" data-test="total">{{ liste ? formaterNombre(liste.total) : '—' }}</span>
          </div>
          <div v-if="erreurListe" class="message erreur">
            <ion-icon :icon="cloudOfflineOutline" />
            <span>{{ erreurListe }}</span>
          </div>
          <p v-else-if="liste && !liste.data.length" class="aide">Aucune perte déclarée aujourd'hui.</p>
          <ul v-else-if="liste" class="lignes">
            <li v-for="p in liste.data" :key="p.id" :class="{ annulee: p.annulee }" :data-test="`perte-${p.id}`">
              <div>
                <span class="ligne1">
                  {{ formaterNombre(p.quantite) }} sachets · {{ p.motif }}
                  <span v-if="p.annulee" class="mini-badge gris">Annulée</span>
                  <span v-else-if="p.anomalie" class="mini-badge">Anomalie</span>
                </span>
                <span class="ligne2"
                  >{{ heure(p.heure) }}<template v-if="p.par"> · {{ p.par }}</template></span
                >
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
import { addOutline, alertCircleOutline, cloudOfflineOutline, listOutline, trashOutline } from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EcranReussite from '@/components/EcranReussite.vue';
import EnTete from '@/components/EnTete.vue';
import { nouvelUuid } from '@/services/bons';
import { confirmer } from '@/services/confirmer';
import { messageErreur } from '@/services/http';
import { erreurNombre, heure, MOTIFS_PERTE, motifPerte } from '@/services/regles';
import { session } from '@/services/session';
import { formaterNombre, perdreOuGarder, pertesDuJour, type ListeDuJour, type Perte } from '@/services/stock';

const router = useRouter();
const quantite = ref<number | null>(null);
const choix = ref('');
const precision = ref('');
const erreur = ref('');
const envoi = ref(false);
const reussite = ref('');
const dejaRecu = ref(false);
const gardeSurTelephone = ref(false); // pas de réseau : gardée sur le téléphone
const liste = ref<ListeDuJour<Perte> | null>(null);
const erreurListe = ref('');
let uuid = nouvelUuid();

const enSecours = computed(() => session.user?.profil === 'gestionnaire');

async function chargerListe() {
  erreurListe.value = '';
  try {
    liste.value = await pertesDuJour();
  } catch (e) {
    erreurListe.value = messageErreur(e);
  }
}

async function enregistrer() {
  erreur.value = erreurNombre(quantite.value) || '';
  if (erreur.value) return;
  const motif = motifPerte(choix.value, precision.value);
  if (!motif) {
    erreur.value = choix.value === 'Autre' ? 'Précisez le motif de la perte.' : 'Choisissez le motif de la perte.';
    return;
  }
  const q = Number(quantite.value);
  if (
    !(await confirmer(
      'Confirmer la perte',
      `Déclarer ${formaterNombre(q)} sachets perdus ? Motif : ${motif}.`,
      'Déclarer',
    ))
  )
    return;
  envoi.value = true;
  try {
    const r = await perdreOuGarder({ uuid, quantite: q, motif });
    dejaRecu.value = r.deja_recu;
    gardeSurTelephone.value = r.local;
    reussite.value = `${formaterNombre(q)} sachets déclarés perdus`;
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
  choix.value = '';
  precision.value = '';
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
  border: 2px solid rgba(220, 60, 70, 0.22);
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
.motifs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.motif {
  border: 1.5px solid var(--bamti-bord);
  background: #f7f9fc;
  border-radius: 999px;
  padding: 9px 14px;
  font-family: inherit;
  font-size: 0.88rem;
  color: var(--bamti-texte);
}
.motif.choisi {
  border-color: var(--ion-color-danger);
  background: rgba(220, 60, 70, 0.08);
  color: var(--ion-color-danger-shade);
  font-weight: 700;
}
ion-button.danger {
  --background: linear-gradient(135deg, #b3262f, #dc3c46 60%, #ef6a72);
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.85rem;
  margin: 8px 2px 4px;
}
.total {
  margin-left: auto;
  font-size: 1.05rem;
  font-weight: 800;
  color: var(--ion-color-danger);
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
.lignes li.annulee .ligne1 {
  text-decoration: line-through;
  color: var(--bamti-texte-doux);
}
.ligne1 {
  display: block;
  font-weight: 700;
}
.ligne2 {
  font-size: 0.82rem;
  color: var(--bamti-texte-doux);
}
.mini-badge {
  display: inline-block;
  font-size: 0.68rem;
  font-weight: 800;
  text-transform: uppercase;
  background: #fff6e2;
  color: #8a5d00;
  padding: 2px 6px;
  border-radius: 6px;
  margin-left: 4px;
  text-decoration: none;
}
.mini-badge.gris {
  background: #eef2f7;
  color: var(--bamti-texte-doux);
}
</style>
