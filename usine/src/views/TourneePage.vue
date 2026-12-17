<template>
  <ion-page>
    <en-tete titre="Tournée" retour="/onglets/revendeurs" />
    <ion-content>
      <div v-if="lecture" class="centre">
        <ion-spinner name="crescent" color="primary" />
        <p>Lecture de la feuille {{ formaterCode(code) }}…</p>
      </div>

      <div v-else-if="erreurLecture" class="marge-haut">
        <div class="carte etat-vide">
          <div class="pastille rouge grande"><ion-icon :icon="alertCircleOutline" /></div>
          <h3>{{ formaterCode(code) }}</h3>
          <p data-test="erreur-lecture">{{ erreurLecture }}</p>
          <ion-button expand="block" class="bouton-principal" @click="lire">Réessayer</ion-button>
          <ion-button expand="block" fill="clear" @click="versListe">Revenir à la liste</ion-button>
        </div>
      </div>

      <!-- ── Réussite ── -->
      <ecran-reussite
        v-else-if="reussite && tournee"
        :titre="reussite"
        :attention="tournee.statut === 'rentree' && tournee.totaux.ramene > 0"
      >
        <template v-if="tournee.statut === 'partie'">
          {{ tournee.livreur }}<template v-if="tournee.immatriculation"> · {{ tournee.immatriculation }}</template
          ><br />
          {{ tournee.totaux.lignes }} client(s) · feuille {{ tournee.code_affiche }}
        </template>
        <template v-else>
          <strong>{{ formaterNombre(tournee.totaux.livre) }}</strong> sachets livrés,
          <strong>{{ formaterNombre(tournee.totaux.ramene) }}</strong> remis en stock.
        </template>
        <template #actions>
          <ion-button expand="block" class="bouton-principal" data-test="suivant" @click="scannerSuivant">
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner une autre feuille
          </ion-button>
          <ion-button expand="block" fill="clear" @click="versListe">Revenir à la liste</ion-button>
        </template>
      </ecran-reussite>

      <template v-else-if="tournee">
        <div class="bandeau">
          <span class="etiquette" :class="COULEUR[tournee.statut]" data-test="statut">{{
            LIBELLE[tournee.statut]
          }}</span>
          <h2 class="code">{{ tournee.code_affiche }}</h2>
          <p>
            {{ tournee.type === 'reservation' ? 'Réservations' : 'Commandes' }} · {{ dateCourte(tournee.date) }}<br />
            <ion-icon :icon="carOutline" /> {{ tournee.livreur
            }}<template v-if="tournee.immatriculation"> · {{ tournee.immatriculation }}</template>
          </p>
        </div>

        <div class="carte chiffres">
          <div>
            <span class="valeur">{{ tournee.totaux.lignes }}</span>
            <span class="libelle">clients</span>
          </div>
          <div v-if="mode === 'depart'" class="fort">
            <span class="valeur" data-test="total-charge">{{ formaterNombre(totalCharge) }}</span>
            <span class="libelle">à charger</span>
          </div>
          <template v-else>
            <div>
              <span class="valeur">{{ formaterNombre(tournee.totaux.charge || tournee.totaux.prevu) }}</span>
              <span class="libelle">{{ tournee.totaux.charge ? 'chargés' : 'prévus' }}</span>
            </div>
            <div class="fort">
              <span class="valeur" data-test="total-livre">{{
                formaterNombre(mode === 'retour' ? calcul.livre : tournee.totaux.livre)
              }}</span>
              <span class="libelle">livrés</span>
            </div>
          </template>
        </div>

        <div class="marge">
          <div v-if="!peutAgir" class="message info" data-test="consultation">
            <ion-icon :icon="eyeOutline" />
            <span>Consultation seule : le chargement et le retour sont faits par l'usine.</span>
          </div>
          <div v-else-if="tournee.statut === 'annulee'" class="message erreur">
            <ion-icon :icon="banOutline" />
            <span>Cette feuille a été annulée sur le web : rien à charger.</span>
          </div>
        </div>

        <!-- ── Départ : quantités par ligne ── -->
        <template v-if="mode === 'depart'">
          <div v-for="l in tournee.lignes" :key="l.id" class="carte ligne" :data-test="`ligne-${l.id}`">
            <div class="ligne-entete">
              <div>
                <span class="client">{{ l.client }}</span>
                <span class="detail"
                  >{{ l.reference }}<template v-if="l.adresse"> · {{ l.adresse }}</template></span
                >
              </div>
              <span class="prevu">{{ totalLigne(l) }}</span>
            </div>
            <p v-if="l.bonus" class="bonus" :data-test="`bonus-${l.id}`">
              <ion-icon :icon="giftOutline" /> {{ l.prevu }} + {{ l.bonus }} de bonus offert
            </p>
            <!-- Commande (bonus F5) : toute la ligne ou rien -->
            <template v-if="l.tout_ou_rien">
              <div v-if="ligneBloquee(l)" class="message attention" data-test="retire-en-partie">
                <ion-icon :icon="alertCircleOutline" />
                <span>Déjà retiré en partie à l'usine (reste {{ l.reste }}) : cette commande ne part pas.</span>
              </div>
              <div v-else class="choix" :data-test="`choix-${l.id}`">
                <ion-button
                  :fill="quantites[l.id] === totalLigne(l) ? 'solid' : 'outline'"
                  :data-test="`tout-${l.id}`"
                  @click="quantites[l.id] = totalLigne(l)"
                  >Tout charger ({{ totalLigne(l) }})</ion-button
                >
                <ion-button
                  :fill="quantites[l.id] === 0 ? 'solid' : 'outline'"
                  color="medium"
                  :data-test="`rien-${l.id}`"
                  @click="quantites[l.id] = 0"
                  >Ne pas charger</ion-button
                >
              </div>
            </template>
            <template v-else>
              <div v-if="retireEnPartie(l)" class="message attention" data-test="retire-en-partie">
                <ion-icon :icon="alertCircleOutline" />
                <span>Déjà retiré en partie à l'usine : reste {{ l.reste }}.</span>
              </div>
              <compteur-quantite v-model="quantites[l.id]" :min="0" :max="l.reste" />
            </template>
          </div>
          <div class="marge">
            <div v-if="erreur" class="message erreur" data-test="erreur-action">
              <ion-icon :icon="alertCircleOutline" />
              <span>{{ erreur }}</span>
            </div>
            <ion-button
              expand="block"
              class="bouton-principal"
              :disabled="envoi"
              data-test="charger"
              @click="demanderDepart"
            >
              <ion-spinner v-if="envoi" name="crescent" />
              <span v-else>Charger {{ formaterNombre(totalCharge) }} sachets</span>
            </ion-button>
          </div>
        </template>

        <!-- ── Retour : ce qui revient par ligne ── -->
        <template v-else-if="mode === 'retour'">
          <div class="marge">
            <p class="aide">
              Tapez ce qui <strong>revient</strong> (compté à l'usine). Le livré se calcule : comparez-le avec la
              colonne « Livré » de la feuille.<template v-if="aDesCommandes">
                Une commande est livrée en entier ou revient en entier.</template
              >
            </p>
            <ion-button
              expand="block"
              fill="outline"
              class="bouton-secondaire"
              data-test="tout-livre"
              @click="toutLivre"
            >
              <ion-icon slot="start" :icon="checkmarkDoneOutline" />
              Tout a été livré (0 partout)
            </ion-button>
          </div>
          <div v-for="l in tournee.lignes" :key="l.id" class="carte ligne" :data-test="`ligne-${l.id}`">
            <div class="ligne-entete">
              <div>
                <span class="client">{{ l.client }}</span>
                <span class="detail"
                  >{{ l.reference }}<template v-if="l.adresse"> · {{ l.adresse }}</template></span
                >
              </div>
              <span class="prevu">{{ l.charge ?? 0 }}</span>
            </div>
            <p v-if="!l.charge" class="aide">Rien chargé pour ce client.</p>
            <!-- Commande (bonus F5) : tout livré ou tout revenu -->
            <div v-else-if="l.tout_ou_rien" class="saisie-retour">
              <div class="choix" :data-test="`choix-${l.id}`">
                <ion-button
                  :fill="revenus[l.id] === 0 ? 'solid' : 'outline'"
                  color="success"
                  :data-test="`livre-tout-${l.id}`"
                  @click="revenus[l.id] = 0"
                  >Tout livré</ion-button
                >
                <ion-button
                  :fill="revenus[l.id] === l.charge ? 'solid' : 'outline'"
                  color="warning"
                  :data-test="`revenu-tout-${l.id}`"
                  @click="revenus[l.id] = l.charge"
                  >Tout revenu ({{ l.charge }})</ion-button
                >
              </div>
              <div class="livre">
                <span class="valeur" :data-test="`livre-${l.id}`">{{ calcul.livreParLigne[l.id] ?? '—' }}</span>
                <span class="libelle">livré</span>
              </div>
            </div>
            <div v-else class="saisie-retour">
              <ion-input
                v-model="revenus[l.id]"
                class="champ"
                fill="outline"
                type="number"
                inputmode="numeric"
                min="0"
                :max="l.charge"
                label="Revenu"
                label-placement="floating"
                :data-test="`revenu-${l.id}`"
              />
              <div class="livre">
                <span class="valeur" :data-test="`livre-${l.id}`">{{ calcul.livreParLigne[l.id] ?? '—' }}</span>
                <span class="libelle">livré</span>
              </div>
            </div>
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
              :disabled="envoi"
              data-test="enregistrer-retour"
              @click="demanderRetour"
            >
              <ion-spinner v-if="envoi" name="crescent" />
              <span v-else>Enregistrer le retour</span>
            </ion-button>
          </div>
        </template>

        <!-- ── Lecture seule ── -->
        <div v-else class="carte">
          <ul class="lecture">
            <li v-for="l in tournee.lignes" :key="l.id" :data-test="`ligne-${l.id}`">
              <div>
                <span class="client">{{ l.client }}</span>
                <span class="detail"
                  >{{ l.reference }}<template v-if="l.adresse"> · {{ l.adresse }}</template></span
                >
              </div>
              <span class="chiffres-ligne">
                <template v-if="l.livre !== null"
                  >{{ l.livre }} livré(s)<template v-if="l.ramene"> · {{ l.ramene }} revenu(s)</template></template
                >
                <template v-else-if="l.charge !== null">{{ l.charge }} chargé(s)</template>
                <template v-else>{{ totalLigne(l) }} prévu(s)</template>
                <span v-if="l.bonus" class="bonus-lecture"><br />dont {{ l.bonus }} de bonus</span>
              </span>
            </li>
          </ul>
          <p v-if="tournee.retour && tournee.retour.commentaire" class="aide">
            Commentaire : {{ tournee.retour.commentaire }}
          </p>
        </div>
      </template>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { Haptics, NotificationType } from '@capacitor/haptics';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonPage,
  IonSpinner,
  IonTextarea,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  alertCircleOutline,
  banOutline,
  carOutline,
  checkmarkDoneOutline,
  eyeOutline,
  giftOutline,
  scanOutline,
} from 'ionicons/icons';
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import CompteurQuantite from '@/components/CompteurQuantite.vue';
import EcranReussite from '@/components/EcranReussite.vue';
import EnTete from '@/components/EnTete.vue';
import { nouvelUuid } from '@/services/bons';
import { formaterCode } from '@/services/code';
import { confirmer } from '@/services/confirmer';
import { messageErreur } from '@/services/http';
import {
  calculRetourTournee,
  chargeParDefaut,
  entierOuNul,
  erreurChargement,
  ligneBloquee,
  retireEnPartie,
  totalLigne,
} from '@/services/regles';
import { aLeDroit } from '@/services/session';
import { formaterNombre } from '@/services/stock';
import { depart, lireTournee, retour, type StatutTournee, type Tournee } from '@/services/tournees';

const LIBELLE: Record<StatutTournee, string> = {
  preparee: 'À charger',
  partie: 'Partie',
  rentree: 'Rentrée',
  annulee: 'Annulée',
};
const COULEUR: Record<StatutTournee, string> = {
  preparee: 'bleu',
  partie: 'orange',
  rentree: 'vert',
  annulee: 'rouge',
};

const route = useRoute();
const router = useRouter();
const code = computed(() => String(route.params.code || ''));

const tournee = ref<Tournee | null>(null);
const lecture = ref(false);
const erreurLecture = ref('');
const erreur = ref('');
const envoi = ref(false);
const reussite = ref('');
const quantites = reactive<Record<number, number | null>>({});
const revenus = reactive<Record<number, string | number | null>>({});
const commentaire = ref('');
let uuid = nouvelUuid();

const peutAgir = computed(() => aLeDroit('stock.scanner'));
const mode = computed<'depart' | 'retour' | 'lecture'>(() => {
  if (!tournee.value || !peutAgir.value) return 'lecture';
  if (tournee.value.statut === 'preparee') return 'depart';
  if (tournee.value.statut === 'partie') return 'retour';
  return 'lecture';
});
const totalCharge = computed(() =>
  (tournee.value?.lignes || []).reduce((s, l) => s + (entierOuNul(quantites[l.id]) ?? 0), 0),
);
const calcul = computed(() => calculRetourTournee(tournee.value?.lignes || [], revenus));
const aDesCommandes = computed(() => (tournee.value?.lignes || []).some((l) => l.tout_ou_rien));

const dateCourte = (d: string) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

function preparer(t: Tournee) {
  tournee.value = t;
  for (const k of Object.keys(quantites)) delete quantites[Number(k)];
  for (const k of Object.keys(revenus)) delete revenus[Number(k)];
  for (const l of t.lignes) {
    quantites[l.id] = chargeParDefaut(l);
    revenus[l.id] = null;
  }
  commentaire.value = '';
  erreur.value = '';
  uuid = nouvelUuid();
}

async function lire() {
  lecture.value = true;
  erreurLecture.value = '';
  try {
    preparer(await lireTournee(code.value));
  } catch (e) {
    tournee.value = null;
    erreurLecture.value = messageErreur(e);
  } finally {
    lecture.value = false;
  }
}

async function demanderDepart() {
  const t = tournee.value;
  if (!t) return;
  erreur.value = erreurChargement(t.lignes, quantites) || '';
  if (erreur.value) return;
  const vehicule = t.immatriculation ? ` (${t.immatriculation})` : '';
  if (
    !(await confirmer(
      'Confirmer le chargement',
      `Charger ${formaterNombre(totalCharge.value)} sachets pour ${t.livreur}${vehicule} ?`,
      'Charger',
    ))
  )
    return;
  envoi.value = true;
  try {
    const q = Object.fromEntries(t.lignes.map((l) => [l.id, Number(entierOuNul(quantites[l.id]) ?? 0)]));
    const r = await depart(t.code, q, uuid);
    tournee.value = r.data;
    reussite.value = `${formaterNombre(r.data.totaux.charge)} sachets chargés`;
    await Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function toutLivre() {
  for (const l of tournee.value?.lignes || []) if (l.charge) revenus[l.id] = 0;
}

async function demanderRetour() {
  const t = tournee.value;
  if (!t) return;
  const c = calcul.value;
  erreur.value = c.erreur || '';
  if (!c.complet) return;
  if (
    !(await confirmer(
      'Confirmer le retour',
      `${formaterNombre(c.livre)} sachets livrés, ${formaterNombre(c.ramene)} remis en stock. Le retour ne pourra plus être modifié.`,
      'Enregistrer',
    ))
  )
    return;
  envoi.value = true;
  try {
    const r = Object.fromEntries(
      t.lignes.filter((l) => l.charge).map((l) => [l.id, Number(entierOuNul(revenus[l.id]))]),
    );
    const rep = await retour(t.code, r, commentaire.value.trim(), uuid);
    tournee.value = rep.data;
    reussite.value = 'Retour enregistré';
    await Haptics.notification({
      type: rep.data.totaux.ramene > 0 ? NotificationType.Warning : NotificationType.Success,
    }).catch(() => undefined);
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
  router.replace({ path: '/onglets/revendeurs', query: { partie: 'tournees' } });
}

onIonViewWillEnter(() => {
  reussite.value = '';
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
  margin: 0 16px 12px;
}
.marge-haut {
  padding-top: 20px;
}
.etat-vide {
  text-align: center;
}
.etat-vide p {
  color: var(--bamti-texte-doux);
}
.pastille.grande {
  width: 64px;
  height: 64px;
  font-size: 2rem;
  margin: 0 auto 10px;
  border-radius: 20px;
}
.etiquette {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 800;
  text-transform: uppercase;
  background: #fff;
}
.etiquette.bleu {
  color: var(--bamti-bleu);
}
.etiquette.orange {
  color: var(--ion-color-warning-shade);
}
.etiquette.vert {
  color: var(--ion-color-success);
}
.etiquette.rouge {
  color: var(--ion-color-danger);
}
.code {
  font-size: 1.8rem;
  font-weight: 800;
  letter-spacing: 2px;
  margin: 8px 0 2px;
}
.bandeau p ion-icon {
  vertical-align: -2px;
}
.chiffres {
  display: flex;
  justify-content: space-around;
  text-align: center;
}
.chiffres .valeur {
  display: block;
  font-size: 1.4rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.chiffres .fort .valeur {
  color: var(--bamti-bleu);
  font-size: 1.8rem;
}
.chiffres .libelle {
  font-size: 0.78rem;
  color: var(--bamti-texte-doux);
}
.ligne {
  margin-bottom: 10px;
}
.ligne-entete {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.client {
  display: block;
  font-weight: 700;
}
.detail {
  font-size: 0.8rem;
  color: var(--bamti-texte-doux);
}
.prevu {
  font-size: 1.3rem;
  font-weight: 800;
  color: var(--bamti-indigo);
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.86rem;
  margin: 0 2px 10px;
}
.saisie-retour {
  display: flex;
  gap: 12px;
  align-items: center;
}
.saisie-retour ion-input {
  flex: 1;
}
.bonus {
  margin: -4px 2px 10px;
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--ion-color-success);
}
.bonus ion-icon {
  vertical-align: -2px;
}
.bonus-lecture {
  font-weight: 600;
  font-size: 0.8rem;
  color: var(--ion-color-success);
}
.choix {
  display: flex;
  gap: 8px;
  flex: 1;
  flex-wrap: wrap;
}
.choix ion-button {
  flex: 1;
  margin: 0;
}
.livre {
  width: 74px;
  text-align: center;
}
.livre .valeur {
  display: block;
  font-size: 1.5rem;
  font-weight: 800;
  color: var(--ion-color-success);
}
.livre .libelle {
  font-size: 0.75rem;
  color: var(--bamti-texte-doux);
}
.lecture {
  list-style: none;
  margin: 0;
  padding: 0;
}
.lecture li {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--bamti-bord);
}
.lecture li:last-child {
  border-bottom: 0;
}
.chiffres-ligne {
  font-weight: 700;
  text-align: right;
  font-size: 0.9rem;
}
</style>
