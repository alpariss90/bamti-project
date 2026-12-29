<template>
  <ion-page>
    <en-tete titre="Bon d'enlèvement" retour="/onglets/scanner" />
    <ion-content>
      <!-- Chargement -->
      <div v-if="chargement && !bon" class="centre">
        <ion-spinner name="crescent" color="primary" />
        <p>Lecture du bon {{ formaterCode(code) }}…</p>
      </div>

      <!-- Bon introuvable / pas de réseau -->
      <div v-else-if="erreurLecture" class="marge-haut">
        <div class="carte etat-vide">
          <div class="pastille rouge grande"><ion-icon :icon="alertCircleOutline" /></div>
          <h3>{{ formaterCode(code) }}</h3>
          <p data-test="erreur-lecture">{{ erreurLecture }}</p>
          <ion-button expand="block" class="bouton-principal" @click="charger">Réessayer</ion-button>
          <ion-button expand="block" fill="clear" @click="scannerSuivant">Scanner un autre bon</ion-button>
        </div>
      </div>

      <template v-else-if="bon">
        <!-- ── Réussite ── -->
        <div v-if="mode === 'succes'" class="marge-haut" data-test="succes">
          <div class="carte succes">
            <div class="coche"><ion-icon :icon="checkmarkOutline" /></div>
            <h2>{{ messageSucces }}</h2>
            <p>
              {{ bon.beneficiaire || 'Client' }} · bon {{ bon.code_affiche }}<br />
              Reste sur le bon : <strong>{{ bon.reste }}</strong> sachet(s)
            </p>
            <div v-if="gardeSurTelephone" class="message attention" data-test="garde-telephone">
              <ion-icon :icon="cloudOfflineOutline" />
              <span>Enregistré sur le téléphone (pas de réseau) : sera envoyé automatiquement.</span>
            </div>
            <ion-button expand="block" class="bouton-principal" data-test="suivant" @click="scannerSuivant">
              <ion-icon slot="start" :icon="scanOutline" />
              Scanner le bon suivant
            </ion-button>
            <ion-button expand="block" fill="clear" data-test="voir-bon" @click="mode = 'detail'"
              >Voir le bon</ion-button
            >
          </div>
        </div>

        <template v-else>
          <!-- ── En-tête du bon ── -->
          <div class="bandeau bandeau-bon">
            <span class="etiquette-statut" :class="COULEUR_STATUT[bon.statut]" data-test="statut">
              {{ LIBELLE_STATUT[bon.statut] }}
            </span>
            <h2 class="code">{{ bon.code_affiche }}</h2>
            <p>{{ bon.origine }} · {{ dateCourte(bon.date_bon) }}</p>
          </div>

          <div class="carte">
            <div class="client">
              <div class="pastille bleu"><ion-icon :icon="personOutline" /></div>
              <div class="client-texte">
                <span class="nom" data-test="beneficiaire">{{ bon.beneficiaire || 'Client non indiqué' }}</span>
                <a v-if="bon.telephone" :href="`tel:${bon.telephone}`" class="tel">
                  <ion-icon :icon="callOutline" /> {{ bon.telephone }}
                </a>
              </div>
            </div>

            <div class="chiffres">
              <div>
                <span class="valeur">{{ bon.quantite_due }}</span>
                <span class="libelle">dû</span>
              </div>
              <div>
                <span class="valeur">{{ bon.quantite_enlevee }}</span>
                <span class="libelle">déjà retiré</span>
              </div>
              <div class="reste">
                <span class="valeur" data-test="reste">{{ bon.reste }}</span>
                <span class="libelle">reste</span>
              </div>
            </div>
            <div class="jauge" aria-hidden="true">
              <div class="jauge-retire" :style="{ width: partRetiree + '%' }" />
            </div>
          </div>

          <div class="marge">
            <div v-if="local" class="message info" data-test="hors-ligne">
              <ion-icon :icon="cloudOfflineOutline" />
              <span>
                <strong>Hors ligne</strong> : données du téléphone{{ copieDu ? ` (copie de ${heure(copieDu)})` : '' }}.
                Le retrait reste possible, il sera envoyé dès que le réseau revient.
              </span>
            </div>
            <div v-if="alerte" class="message attention" data-test="alerte-double">
              <ion-icon :icon="timeOutline" />
              <span>
                <strong>Attention, double remise ?</strong><br />
                {{ alerte }}
              </span>
            </div>
            <div v-if="blocage" class="message erreur" data-test="blocage">
              <ion-icon :icon="banOutline" />
              <span>{{ blocage }}</span>
            </div>
            <div v-if="!peutSortir" class="message info" data-test="consultation">
              <ion-icon :icon="eyeOutline" />
              <span>Consultation seule : la sortie des sachets est faite par l'usine.</span>
            </div>
          </div>

          <!-- ── Formulaire : retirer ── -->
          <div v-if="mode === 'retirer'" class="carte formulaire" data-test="form-retirer">
            <div class="carte-titre">
              <ion-icon :icon="arrowUpCircleOutline" />
              Remettre des sachets
            </div>
            <compteur-quantite v-model="quantite" :max="bon.reste" />
            <p class="aide">Proposé : tout le reste ({{ bon.reste }}). Vous pouvez baisser, pas dépasser.</p>
            <div v-if="erreurAction" class="message erreur" data-test="erreur-action">
              <ion-icon :icon="alertCircleOutline" />
              <span>{{ erreurAction }}</span>
            </div>
            <ion-button
              expand="block"
              class="bouton-principal"
              :disabled="envoi"
              data-test="confirmer-retrait"
              @click="demanderRetrait"
            >
              <ion-spinner v-if="envoi" name="crescent" />
              <span v-else>Remettre {{ quantite || 0 }} sachet(s)</span>
            </ion-button>
            <ion-button expand="block" fill="clear" color="medium" :disabled="envoi" @click="annulerAction"
              >Annuler</ion-button
            >
          </div>

          <!-- ── Formulaire : ramener ── -->
          <div v-else-if="mode === 'ramener'" class="carte formulaire" data-test="form-ramener">
            <div class="carte-titre">
              <ion-icon :icon="arrowDownCircleOutline" />
              Ramener des sachets sur ce bon
            </div>
            <compteur-quantite v-model="quantite" :max="bon.quantite_enlevee" />
            <p class="aide">Au plus {{ bon.quantite_enlevee }} (ce qui a été retiré).</p>

            <span class="sous-titre">Motif du retour</span>
            <div class="motifs">
              <button
                v-for="m in MOTIFS_RETOUR"
                :key="m"
                type="button"
                class="motif"
                :class="{ choisi: choixMotif === m }"
                :data-test="`motif-${m}`"
                @click="choixMotif = m"
              >
                {{ m === 'Autre' ? 'Autre (préciser)' : m }}
              </button>
            </div>
            <ion-input
              v-if="choixMotif === 'Autre'"
              v-model="precisionMotif"
              class="champ"
              fill="outline"
              label="Précisez le motif"
              label-placement="floating"
              data-test="precision-motif"
            />
            <p class="aide">Des sachets abîmés ne sont pas un retour : déclarez-les en perte (onglet Stock).</p>

            <div v-if="erreurAction" class="message erreur" data-test="erreur-action">
              <ion-icon :icon="alertCircleOutline" />
              <span>{{ erreurAction }}</span>
            </div>
            <ion-button
              expand="block"
              class="bouton-principal"
              :disabled="envoi"
              data-test="confirmer-retour"
              @click="demanderRetour"
            >
              <ion-spinner v-if="envoi" name="crescent" />
              <span v-else>Ramener {{ quantite || 0 }} sachet(s)</span>
            </ion-button>
            <ion-button expand="block" fill="clear" color="medium" :disabled="envoi" @click="annulerAction"
              >Annuler</ion-button
            >
          </div>

          <!-- ── Boutons d'action ── -->
          <div v-else-if="peutSortir" class="marge actions">
            <ion-button
              v-if="!blocage"
              expand="block"
              class="bouton-principal"
              data-test="retirer"
              @click="ouvrir('retirer')"
            >
              <ion-icon slot="start" :icon="arrowUpCircleOutline" />
              Retirer des sachets
            </ion-button>
            <ion-button
              v-if="retourPossible(bon)"
              expand="block"
              fill="outline"
              class="bouton-secondaire"
              data-test="ramener"
              @click="ouvrir('ramener')"
            >
              <ion-icon slot="start" :icon="arrowDownCircleOutline" />
              Ramener des sachets
            </ion-button>
          </div>

          <!-- ── Historique ── -->
          <div class="carte">
            <div class="carte-titre">
              <ion-icon :icon="timeOutline" />
              Historique du bon
            </div>
            <p v-if="local" class="aide">L'historique sera visible avec le réseau.</p>
            <p v-else-if="!bon.historique.length" class="aide">Aucun mouvement pour l'instant.</p>
            <ul v-else class="historique" data-test="historique">
              <li v-for="(m, i) in bon.historique" :key="i">
                <span class="puce" :class="m.type" />
                <div>
                  <span class="ligne1">
                    {{ libelleMouvement(m.type) }} de {{ m.quantite }} sachet(s)
                    <span v-if="m.anomalie" class="mini-badge">Anomalie</span>
                  </span>
                  <span class="ligne2">{{ dateHeure(m.date) }}{{ m.par ? ` · ${m.par}` : '' }}</span>
                </div>
              </li>
            </ul>
          </div>
        </template>
      </template>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Haptics, NotificationType } from '@capacitor/haptics';
import {
  alertController,
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonPage,
  IonSpinner,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  alertCircleOutline,
  arrowDownCircleOutline,
  arrowUpCircleOutline,
  banOutline,
  callOutline,
  checkmarkOutline,
  cloudOfflineOutline,
  eyeOutline,
  personOutline,
  scanOutline,
  timeOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EnTete from '@/components/EnTete.vue';
import { lireBonOuLocal, nouvelUuid, ramenerOuGarder, retirerOuGarder, type Bon } from '@/services/bons';
import { formaterCode } from '@/services/code';
import { messageErreur } from '@/services/http';
import {
  alerteDoubleRemise,
  blocageRetrait,
  COULEUR_STATUT,
  dateHeure,
  erreurQuantite,
  heure,
  LIBELLE_STATUT,
  libelleMouvement,
  MOTIFS_RETOUR,
  motifRetour,
  retourPossible,
} from '@/services/regles';
import { aLeDroit } from '@/services/session';

const route = useRoute();
const router = useRouter();

const code = computed(() => String(route.params.code || ''));
const bon = ref<Bon | null>(null);
const chargement = ref(false);
const erreurLecture = ref('');
const mode = ref<'detail' | 'retirer' | 'ramener' | 'succes'>('detail');
const quantite = ref<number | null>(null);
const choixMotif = ref('');
const precisionMotif = ref('');
const erreurAction = ref('');
const envoi = ref(false);
const messageSucces = ref('');
const local = ref(false); // bon lu dans la copie du téléphone (hors ligne)
const copieDu = ref('');
const gardeSurTelephone = ref(false); // dernière opération gardée sur le téléphone
let uuidEnCours = '';

const peutSortir = computed(() => aLeDroit('stock.scanner'));
const blocage = computed(() => (bon.value ? blocageRetrait(bon.value) : null));
const alerte = computed(() => (bon.value && !blocage.value ? alerteDoubleRemise(bon.value) : null));
const partRetiree = computed(() =>
  bon.value && bon.value.quantite_due > 0
    ? Math.min(100, Math.round((bon.value.quantite_enlevee / bon.value.quantite_due) * 100))
    : 0,
);

const dateCourte = (d: string) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

async function charger() {
  chargement.value = true;
  erreurLecture.value = '';
  try {
    const lecture = await lireBonOuLocal(code.value);
    const lu = lecture.bon;
    local.value = lecture.local;
    copieDu.value = lecture.copieDu;
    // Bon d'un revendeur scanné par l'usine : directement à l'écran de chargement (décision du 2026-11-26)
    if (lu.est_revendeur && !lecture.local && aLeDroit('journees_revendeur.charger')) {
      router.replace(`/onglets/revendeurs/charger/${lu.code}`);
      return;
    }
    // Bon d'une sortie chauffeur : écran de la sortie (chargement ou retour, en ligne)
    if (lu.est_sortie && !lecture.local) {
      router.replace(`/onglets/revendeurs/sortie/${lu.code}`);
      return;
    }
    bon.value = lu;
  } catch (e) {
    bon.value = null;
    erreurLecture.value = messageErreur(e);
  } finally {
    chargement.value = false;
  }
}

// Ouvre un formulaire : nouveau numéro d'opération (un double appui garde le même → jamais deux sorties)
function ouvrir(action: 'retirer' | 'ramener') {
  if (!bon.value) return;
  mode.value = action;
  quantite.value = action === 'retirer' ? bon.value.reste : null;
  choixMotif.value = '';
  precisionMotif.value = '';
  erreurAction.value = '';
  uuidEnCours = nouvelUuid();
}

function annulerAction() {
  mode.value = 'detail';
  erreurAction.value = '';
}

async function confirmer(titre: string, message: string, bouton: string): Promise<boolean> {
  const alerteConfirmation = await alertController.create({
    header: titre,
    message,
    buttons: [
      { text: 'Annuler', role: 'cancel' },
      { text: bouton, role: 'confirm' },
    ],
  });
  await alerteConfirmation.present();
  const { role } = await alerteConfirmation.onDidDismiss();
  return role === 'confirm';
}

async function reussite(message: string, nouveauBon: Bon, garde: boolean) {
  bon.value = nouveauBon;
  gardeSurTelephone.value = garde;
  messageSucces.value = message;
  mode.value = 'succes';
  uuidEnCours = '';
  await Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
}

async function demanderRetrait() {
  if (!bon.value) return;
  erreurAction.value = erreurQuantite(quantite.value, bon.value.reste, 'retirer') || '';
  if (erreurAction.value) return;
  const q = Number(quantite.value);
  const ok = await confirmer(
    'Confirmer le retrait',
    `Remettre ${q} sachet(s) à ${bon.value.beneficiaire || 'ce client'} ?`,
    'Remettre',
  );
  if (!ok) return;
  envoi.value = true;
  try {
    const r = await retirerOuGarder(bon.value, q, uuidEnCours);
    await reussite(`${q} sachet(s) remis`, r.bon, r.local);
  } catch (e) {
    erreurAction.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

async function demanderRetour() {
  if (!bon.value) return;
  erreurAction.value = erreurQuantite(quantite.value, bon.value.quantite_enlevee, 'ramener') || '';
  if (erreurAction.value) return;
  const motif = motifRetour(choixMotif.value, precisionMotif.value);
  if (!motif) {
    erreurAction.value =
      choixMotif.value === 'Autre' ? 'Précisez le motif du retour.' : 'Choisissez le motif du retour.';
    return;
  }
  const q = Number(quantite.value);
  const ok = await confirmer('Confirmer le retour', `Ramener ${q} sachet(s) en stock ? Motif : ${motif}.`, 'Ramener');
  if (!ok) return;
  envoi.value = true;
  try {
    const r = await ramenerOuGarder(bon.value, q, motif, uuidEnCours);
    await reussite(`${q} sachet(s) ramené(s) en stock`, r.bon, r.local);
  } catch (e) {
    erreurAction.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function scannerSuivant() {
  router.replace({ path: '/onglets/scanner', query: { camera: '1' } });
}

onIonViewWillEnter(() => {
  mode.value = 'detail';
  gardeSurTelephone.value = false;
  charger();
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
  margin: 0 16px;
}
.marge-haut {
  padding-top: 20px;
}
.etat-vide {
  text-align: center;
}
.pastille.grande {
  width: 64px;
  height: 64px;
  font-size: 2rem;
  margin: 0 auto 10px;
  border-radius: 20px;
}
.etat-vide h3 {
  margin: 0;
  font-size: 1.3rem;
  letter-spacing: 1px;
}
.etat-vide p {
  color: var(--bamti-texte-doux);
}

/* En-tête du bon */
.bandeau-bon .code {
  font-size: 1.9rem;
  font-weight: 800;
  letter-spacing: 2px;
  margin: 8px 0 2px;
  font-variant-numeric: tabular-nums;
}
.etiquette-statut {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 800;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  background: #fff;
}
.etiquette-statut.bleu {
  color: var(--bamti-bleu);
}
.etiquette-statut.orange {
  color: var(--ion-color-warning-shade);
}
.etiquette-statut.vert {
  color: var(--ion-color-success);
}
.etiquette-statut.rouge {
  color: var(--ion-color-danger);
}
.etiquette-statut.indigo {
  color: var(--bamti-indigo);
}

/* Client et chiffres */
.client {
  display: flex;
  gap: 12px;
  align-items: center;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--bamti-bord);
  margin-bottom: 14px;
}
.client-texte {
  display: flex;
  flex-direction: column;
}
.nom {
  font-weight: 700;
  font-size: 1.08rem;
}
.tel {
  color: var(--bamti-bleu);
  text-decoration: none;
  font-size: 0.92rem;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
}
.chiffres {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  text-align: center;
}
.chiffres .valeur {
  display: block;
  font-size: 1.5rem;
  font-weight: 800;
}
.chiffres .libelle {
  font-size: 0.78rem;
  color: var(--bamti-texte-doux);
}
.chiffres .reste .valeur {
  color: var(--bamti-bleu);
  font-size: 1.9rem;
}
.jauge {
  height: 10px;
  border-radius: 999px;
  background: rgba(10, 127, 201, 0.14);
  margin-top: 14px;
  overflow: hidden;
}
.jauge-retire {
  height: 100%;
  border-radius: 999px;
  background: var(--bamti-degrade-horizontal);
  transition: width 0.5s ease;
}

/* Actions et formulaires */
.actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}
.formulaire {
  border: 2px solid rgba(10, 127, 201, 0.25);
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.85rem;
  margin: 8px 2px 12px;
}
.sous-titre {
  display: block;
  font-weight: 700;
  font-size: 0.9rem;
  margin: 4px 0 8px;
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
  border-color: var(--bamti-bleu);
  background: rgba(10, 127, 201, 0.1);
  color: var(--bamti-bleu-fonce);
  font-weight: 700;
}

/* Historique */
.historique {
  list-style: none;
  margin: 0;
  padding: 0;
}
.historique li {
  display: flex;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--bamti-bord);
}
.historique li:last-child {
  border-bottom: 0;
}
.puce {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-top: 6px;
  flex-shrink: 0;
  background: var(--bamti-bleu);
}
.puce.retour {
  background: var(--ion-color-success);
}
.puce.perte {
  background: var(--ion-color-danger);
}
.ligne1 {
  display: block;
  font-weight: 600;
}
.ligne2 {
  font-size: 0.82rem;
  color: var(--bamti-texte-doux);
}
.mini-badge {
  font-size: 0.68rem;
  font-weight: 800;
  text-transform: uppercase;
  background: #fff6e2;
  color: #8a5d00;
  padding: 2px 6px;
  border-radius: 6px;
  margin-left: 4px;
}

/* Réussite */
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
.succes .message {
  text-align: left;
  margin-bottom: 16px;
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
