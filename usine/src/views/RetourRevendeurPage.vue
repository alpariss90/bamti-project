<template>
  <ion-page>
    <en-tete titre="Retour du soir" retour="/onglets/revendeurs" />
    <ion-content>
      <div v-if="lecture" class="centre">
        <ion-spinner name="crescent" color="primary" />
        <p>Chargement de la journée…</p>
      </div>

      <div v-else-if="erreurLecture" class="marge-haut">
        <div class="carte etat-vide">
          <div class="pastille rouge grande"><ion-icon :icon="alertCircleOutline" /></div>
          <p data-test="erreur-lecture">{{ erreurLecture }}</p>
          <ion-button expand="block" class="bouton-principal" @click="lire">Réessayer</ion-button>
          <ion-button expand="block" fill="clear" @click="versListe">Revenir à la liste</ion-button>
        </div>
      </div>

      <!-- ── Résultat ── -->
      <div v-else-if="resultat && journee" class="marge-haut" data-test="resultat">
        <div class="carte succes">
          <div class="coche" :class="{ attention: resultat.dette > 0 || resultat.anomalie }">
            <ion-icon :icon="resultat.dette > 0 || resultat.anomalie ? alertOutline : checkmarkOutline" />
          </div>
          <h2>Retour enregistré</h2>
          <p>
            <strong>{{ journee.revendeur }}</strong><br />
            {{ resultat.ramene }} sachets + {{ resultat.bonus_ramene }} de bonus remis en stock.
          </p>
          <div v-if="resultat.dette > 0" class="message erreur" data-test="dette">
            <ion-icon :icon="alertCircleOutline" />
            <span
              >Dette du revendeur : <strong>{{ resultat.dette }}</strong> sachet(s).</span
            >
          </div>
          <div v-if="resultat.anomalie" class="message attention" data-test="anomalie">
            <ion-icon :icon="warningOutline" />
            <span>Anomalie à vérifier : {{ resultat.surplus }} sachet(s) de plus que prévu.</span>
          </div>
          <div v-if="!resultat.dette && !resultat.anomalie" class="message succes">
            <ion-icon :icon="checkmarkCircleOutline" />
            <span>Tout est juste : aucune dette.</span>
          </div>
          <ion-button expand="block" class="bouton-principal" data-test="vers-liste" @click="versListe"
            >Revenir à la liste</ion-button
          >
        </div>
      </div>

      <!-- ── Saisie ── -->
      <template v-else-if="journee">
        <div class="bandeau">
          <h2 data-test="revendeur">{{ journee.revendeur }}</h2>
          <p>
            Journée du {{ dateCourte(journee.date) }}
            <template v-if="journee.cloture_par === 'gestionnaire'"> · clôturée par le gestionnaire</template>
          </p>
        </div>

        <div class="carte">
          <div class="chiffres">
            <div>
              <span class="valeur">{{ journee.charge }}</span>
              <span class="libelle">chargé</span>
            </div>
            <div>
              <span class="valeur">{{ journee.bonus }}</span>
              <span class="libelle">bonus</span>
            </div>
            <div>
              <span class="valeur">{{ journee.vendu }}</span>
              <span class="libelle">vendu</span>
            </div>
            <div class="doit">
              <span class="valeur" data-test="doit-ramener">{{ journee.doit_ramener }}</span>
              <span class="libelle">doit ramener</span>
            </div>
          </div>
          <div class="argent">
            <span
              >Encaissé : <strong>{{ formaterNombre(journee.encaisse) }} F</strong></span
            >
            <span v-if="journee.remise">
              Remise à {{ journee.remise.destinataire }} :
              {{ LIBELLE_REMISE[journee.remise.statut] || journee.remise.statut }}
            </span>
            <span v-else>Rien à remettre</span>
          </div>
        </div>

        <div class="carte formulaire">
          <div class="carte-titre">
            <ion-icon :icon="arrowDownCircleOutline" />
            Ce que le revendeur ramène
          </div>
          <p class="aide">Comptez les sachets avant de taper (rien n'est prérempli).</p>

          <ion-input
            v-model="ramene"
            class="champ"
            fill="outline"
            type="number"
            inputmode="numeric"
            min="0"
            label="Sachets ramenés (hors bonus)"
            label-placement="floating"
            data-test="ramene"
          />
          <ion-input
            v-model="bonusRamene"
            class="champ"
            fill="outline"
            type="number"
            inputmode="numeric"
            min="0"
            label="Bonus ramené"
            label-placement="floating"
            data-test="bonus-ramene"
          />

          <span class="sous-titre">Bonus ({{ journee.bonus }} remis le matin)</span>
          <div class="choix">
            <button
              type="button"
              class="option"
              :class="{ choisi: bonus === 'correct' }"
              data-test="bonus-correct"
              @click="bonus = 'correct'"
            >
              <ion-icon :icon="checkmarkCircleOutline" /> Bonus correct
            </button>
            <button
              type="button"
              class="option"
              :class="{ choisi: bonus === 'manque' }"
              data-test="bonus-manque"
              @click="bonus = 'manque'"
            >
              <ion-icon :icon="removeCircleOutline" /> Il manque…
            </button>
          </div>
          <ion-input
            v-if="bonus === 'manque'"
            v-model="manqueBonus"
            class="champ"
            fill="outline"
            type="number"
            inputmode="numeric"
            min="1"
            label="Sachets qui manquent sur le bonus"
            label-placement="floating"
            data-test="manque-bonus"
          />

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

        <!-- Calcul en direct -->
        <div class="carte apercu" :class="couleurApercu" data-test="apercu">
          <div class="ligne">
            <span>Manque de sachets</span><strong>{{ calcul.manqueSachets }}</strong>
          </div>
          <div class="ligne">
            <span>Manque sur le bonus</span><strong>{{ calcul.manqueBonus }}</strong>
          </div>
          <div class="ligne total">
            <span>Dette</span><strong data-test="dette-apercu">{{ calcul.dette }}</strong>
          </div>
          <div v-if="calcul.surplus > 0" class="ligne surplus" data-test="surplus-apercu">
            <span>Surplus (anomalie à vérifier)</span><strong>{{ calcul.surplus }}</strong>
          </div>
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
            data-test="enregistrer"
            @click="demanderEnregistrement"
          >
            <ion-spinner v-if="envoi" name="crescent" />
            <span v-else>Enregistrer le retour</span>
          </ion-button>
          <ion-button expand="block" fill="clear" color="medium" :disabled="envoi" @click="versListe"
            >Annuler</ion-button
          >
        </div>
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
  IonTextarea,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  alertCircleOutline,
  alertOutline,
  arrowDownCircleOutline,
  checkmarkCircleOutline,
  checkmarkOutline,
  removeCircleOutline,
  warningOutline,
} from 'ionicons/icons';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import { messageErreur } from '@/services/http';
import { calculRetour, entierOuNul } from '@/services/regles';
import {
  enregistrerRetour,
  listeDuJour,
  preparerRetour,
  type PreparationRetour,
  type ResultatRetour,
} from '@/services/revendeurs';
import { formaterNombre } from '@/services/stock';

const LIBELLE_REMISE: Record<string, string> = {
  en_attente: 'en attente',
  recue: 'reçue',
  refusee: 'refusée',
  annulee: 'annulée',
};

const route = useRoute();
const router = useRouter();
const idJournee = computed(() => String(route.params.journee || ''));

const lecture = ref(false);
const erreurLecture = ref('');
const journee = ref<PreparationRetour | null>(null);
const ramene = ref<string | number | null>(null);
const bonusRamene = ref<string | number | null>(null);
const bonus = ref<'correct' | 'manque' | ''>('');
const manqueBonus = ref<string | number | null>(null);
const commentaire = ref('');
const erreur = ref('');
const envoi = ref(false);
const resultat = ref<ResultatRetour | null>(null);

const calcul = computed(() =>
  calculRetour(
    { doit_ramener: journee.value?.doit_ramener ?? 0, bonus: journee.value?.bonus ?? 0 },
    { ramene: ramene.value, bonusRamene: bonusRamene.value, bonus: bonus.value, manqueBonus: manqueBonus.value },
  ),
);
const couleurApercu = computed(() => {
  if (!calcul.value.complet) return 'neutre';
  if (calcul.value.dette > 0) return 'rouge';
  if (calcul.value.anomalie) return 'orange';
  return 'vert';
});

const dateCourte = (d: string) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

async function lire() {
  lecture.value = true;
  erreurLecture.value = '';
  try {
    journee.value = await preparerRetour(idJournee.value);
  } catch (e) {
    journee.value = null;
    erreurLecture.value = messageErreur(e);
  } finally {
    lecture.value = false;
  }
}

async function demanderEnregistrement() {
  const j = journee.value;
  if (!j) return;
  const c = calcul.value;
  erreur.value = c.erreur || '';
  if (!c.complet) return;

  const r = entierOuNul(ramene.value) as number;
  const br = entierOuNul(bonusRamene.value) as number;
  const morceaux = [`${j.revendeur} ramène ${r} sachets + ${br} de bonus.`];
  morceaux.push(c.dette > 0 ? `Dette : ${c.dette} sachet(s).` : 'Aucune dette.');
  if (c.anomalie) morceaux.push(`Surplus : ${c.surplus} sachet(s) (anomalie à vérifier).`);
  morceaux.push('Le retour ne pourra plus être modifié.');

  const alerte = await alertController.create({
    header: 'Confirmer le retour',
    message: morceaux.join(' '),
    buttons: [
      { text: 'Annuler', role: 'cancel' },
      { text: 'Enregistrer', role: 'confirm' },
    ],
  });
  await alerte.present();
  const { role } = await alerte.onDidDismiss();
  if (role !== 'confirm') return;

  envoi.value = true;
  try {
    const rep = await enregistrerRetour(j.id_journee, {
      ramene: r,
      bonus_ramene: br,
      bonus: bonus.value as 'correct' | 'manque',
      manque_bonus: bonus.value === 'manque' ? Number(manqueBonus.value) : null,
      commentaire: commentaire.value.trim(),
    });
    resultat.value = rep.data;
    await Haptics.notification({
      type: rep.data.dette > 0 || rep.data.anomalie ? NotificationType.Warning : NotificationType.Success,
    }).catch(() => undefined);
    listeDuJour().catch(() => undefined); // met à jour le compteur de l'onglet
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    envoi.value = false;
  }
}

function versListe() {
  router.replace('/onglets/revendeurs');
}

onIonViewWillEnter(() => {
  resultat.value = null;
  ramene.value = null;
  bonusRamene.value = null;
  bonus.value = '';
  manqueBonus.value = null;
  commentaire.value = '';
  erreur.value = '';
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
.chiffres {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  text-align: center;
}
.chiffres .valeur {
  display: block;
  font-size: 1.35rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.chiffres .libelle {
  font-size: 0.74rem;
  color: var(--bamti-texte-doux);
}
.chiffres .doit .valeur {
  color: var(--bamti-bleu);
  font-size: 1.7rem;
}
.argent {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--bamti-bord);
  font-size: 0.85rem;
  color: var(--bamti-texte-doux);
}
.formulaire {
  border: 2px solid rgba(10, 127, 201, 0.25);
}
.formulaire ion-input,
.formulaire ion-textarea {
  margin-bottom: 12px;
}
.aide {
  color: var(--bamti-texte-doux);
  font-size: 0.85rem;
  margin: 0 2px 14px;
}
.sous-titre {
  display: block;
  font-weight: 700;
  font-size: 0.9rem;
  margin: 4px 0 8px;
}
.choix {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 12px;
}
.option {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1.5px solid var(--bamti-bord);
  background: #f7f9fc;
  border-radius: 14px;
  padding: 12px 8px;
  font-family: inherit;
  font-size: 0.92rem;
  color: var(--bamti-texte);
}
.option ion-icon {
  font-size: 1.2rem;
}
.option.choisi {
  border-color: var(--bamti-bleu);
  background: rgba(10, 127, 201, 0.1);
  color: var(--bamti-bleu-fonce);
  font-weight: 700;
}
.apercu {
  border-left: 6px solid var(--bamti-bord);
}
.apercu.vert {
  border-left-color: var(--ion-color-success);
  background: #effaf5;
}
.apercu.rouge {
  border-left-color: var(--ion-color-danger);
  background: #fdf1f2;
}
.apercu.orange {
  border-left-color: var(--ion-color-warning);
  background: #fff8e8;
}
.apercu .ligne {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
  font-size: 0.95rem;
}
.apercu .ligne strong {
  font-variant-numeric: tabular-nums;
}
.apercu .total {
  border-top: 1px solid var(--bamti-bord);
  margin-top: 4px;
  padding-top: 8px;
  font-size: 1.1rem;
  font-weight: 800;
}
.apercu.rouge .total strong {
  color: var(--ion-color-danger);
}
.apercu .surplus {
  color: #8a5d00;
  font-weight: 700;
}
.succes {
  text-align: center;
  padding: 32px 20px 20px;
}
.succes .message {
  text-align: left;
  margin-bottom: 12px;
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
.coche.attention {
  background: linear-gradient(135deg, #e8a20c, #f5c04a);
  box-shadow: 0 12px 30px rgba(232, 162, 12, 0.35);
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
  margin: 0 0 16px;
}
</style>
