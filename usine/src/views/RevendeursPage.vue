<template>
  <ion-page>
    <en-tete titre="Livraisons" />
    <ion-content>
      <ion-refresher slot="fixed" @ionRefresh="rafraichir($event)">
        <ion-refresher-content />
      </ion-refresher>

      <!-- Étape 3 F6 : deux façons de sortir des sachets pour livrer -->
      <div class="parties">
        <ion-segment v-model="partie" data-test="parties" @ionChange="charger">
          <ion-segment-button value="revendeurs" data-test="partie-revendeurs">
            <ion-label>Revendeurs</ion-label>
          </ion-segment-button>
          <ion-segment-button value="tournees" data-test="partie-tournees">
            <ion-label>Tournées</ion-label>
          </ion-segment-button>
          <ion-segment-button value="sorties" data-test="partie-sorties">
            <ion-label>Sorties</ion-label>
          </ion-segment-button>
        </ion-segment>
      </div>

      <template v-if="partie === 'tournees'">
        <div class="bandeau">
          <h2>Tournées</h2>
          <p>Feuilles des commandes et des réservations : chargement le matin, retour le soir.</p>
          <ion-button
            v-if="peutTournees"
            class="bouton-scan"
            data-test="scanner-feuille"
            @click="router.push({ path: '/onglets/scanner', query: { camera: '1' } })"
          >
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner une feuille de tournée
          </ion-button>
        </div>
        <div v-if="!peutTournees" class="marge">
          <div class="message info">
            <ion-icon :icon="eyeOutline" />
            <span>Consultation seule : le chargement et le retour sont faits par l'usine.</span>
          </div>
        </div>
        <liste-tournees ref="listeTournees" />
      </template>

      <!-- Sorties chauffeur (F5) : à charger aujourd'hui, en ville (retour à faire) -->
      <template v-else-if="partie === 'sorties'">
        <div class="bandeau">
          <h2>Sorties chauffeur</h2>
          <p>Autorisées par l'admin : chargement en totalité, puis retour des sachets non vendus.</p>
          <ion-button
            v-if="peutSorties"
            class="bouton-scan"
            data-test="scanner-sortie"
            @click="router.push({ path: '/onglets/scanner', query: { camera: '1' } })"
          >
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner le bon d'une sortie
          </ion-button>
        </div>
        <div v-if="!peutSorties" class="marge">
          <div class="message info">
            <ion-icon :icon="eyeOutline" />
            <span>Consultation seule : le chargement et le retour sont faits par l'usine.</span>
          </div>
        </div>
        <div v-if="erreur" class="marge">
          <div class="message erreur" data-test="erreur-sorties">
            <ion-icon :icon="cloudOfflineOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button expand="block" fill="outline" class="bouton-secondaire" @click="charger">Réessayer</ion-button>
        </div>
        <template v-if="sorties">
          <div class="carte" data-test="sorties-a-charger">
            <div class="carte-titre">
              <ion-icon :icon="arrowUpCircleOutline" />
              À charger
              <span class="compte bleu">{{ sorties.a_charger.length }}</span>
            </div>
            <p v-if="!sorties.a_charger.length" class="vide">Aucune sortie à charger aujourd'hui.</p>
            <ul v-else class="lignes">
              <li v-for="s in sorties.a_charger" :key="s.id" :data-test="`sortie-a-charger-${s.id}`">
                <span class="avatar bleu">{{ initiales(s.chauffeur) }}</span>
                <div class="texte">
                  <span class="nom">{{ s.chauffeur }}</span>
                  <span class="detail">{{ s.immatriculation }} · bon {{ s.code_affiche }}</span>
                </div>
                <div class="droite">
                  <span class="total">{{ s.quantite }}</span>
                  <ion-button
                    v-if="s.code"
                    size="small"
                    class="bouton-principal petit"
                    :data-test="`ouvrir-sortie-${s.id}`"
                    @click="router.push(`/onglets/revendeurs/sortie/${s.code}`)"
                    >{{ peutSorties ? 'Charger' : 'Voir' }}</ion-button
                  >
                </div>
              </li>
            </ul>
          </div>
          <div class="carte" data-test="sorties-en-ville">
            <div class="carte-titre">
              <ion-icon :icon="arrowDownCircleOutline" />
              En ville (retour à faire)
              <span class="compte orange">{{ sorties.en_ville.length }}</span>
            </div>
            <p v-if="!sorties.en_ville.length" class="vide">Aucune sortie en ville.</p>
            <ul v-else class="lignes">
              <li v-for="s in sorties.en_ville" :key="s.id" :data-test="`sortie-en-ville-${s.id}`">
                <span class="avatar orange">{{ initiales(s.chauffeur) }}</span>
                <div class="texte">
                  <span class="nom">{{ s.chauffeur }}</span>
                  <span class="detail">{{ s.immatriculation }} · {{ s.quantite }} chargés</span>
                  <span v-if="retardRetour(s.date_sortie, sorties.date)" class="retard">
                    En retard ({{ retardRetour(s.date_sortie, sorties.date) }})
                  </span>
                </div>
                <div class="droite">
                  <ion-button
                    v-if="s.code"
                    size="small"
                    class="bouton-principal petit"
                    :data-test="`retour-sortie-${s.id}`"
                    @click="router.push(`/onglets/revendeurs/sortie/${s.code}`)"
                    >{{ peutSorties ? 'Retour' : 'Voir' }}</ion-button
                  >
                </div>
              </li>
            </ul>
          </div>
        </template>
      </template>

      <template v-else>
        <div class="bandeau">
          <h2>Revendeurs</h2>
          <p>{{ liste ? dateLongue(liste.date) : 'Chargements du matin et retours du soir' }}</p>
          <ion-button
            v-if="peutCharger"
            class="bouton-scan"
            data-test="scanner-revendeur"
            @click="router.push({ path: '/onglets/scanner', query: { camera: '1' } })"
          >
            <ion-icon slot="start" :icon="scanOutline" />
            Scanner le bon d'un revendeur
          </ion-button>
        </div>

        <div v-if="!peutCharger && !peutRetour" class="marge">
          <div class="message info" data-test="consultation">
            <ion-icon :icon="eyeOutline" />
            <span>Consultation seule : les chargements et les retours sont faits par l'usine.</span>
          </div>
        </div>

        <div v-if="erreur" class="marge">
          <div class="message erreur" data-test="erreur-liste">
            <ion-icon :icon="cloudOfflineOutline" />
            <span>{{ erreur }}</span>
          </div>
          <ion-button expand="block" fill="outline" class="bouton-secondaire" @click="charger">Réessayer</ion-button>
        </div>

        <div v-if="chargement && !liste" class="carte squelette-carte">
          <div class="squelette" />
          <div class="squelette" />
        </div>

        <template v-if="liste">
          <!-- ── À charger ── -->
          <div class="carte" data-test="a-charger">
            <div class="carte-titre">
              <ion-icon :icon="arrowUpCircleOutline" />
              À charger
              <span class="compte bleu">{{ liste.a_charger.length }}</span>
            </div>
            <p v-if="!liste.a_charger.length" class="vide">Aucun chargement en attente.</p>
            <ul v-else class="lignes">
              <li v-for="c in liste.a_charger" :key="c.id_chargement" :data-test="`a-charger-${c.id_chargement}`">
                <span class="avatar bleu">{{ initiales(c.revendeur) }}</span>
                <div class="texte">
                  <span class="nom">{{ c.revendeur }}</span>
                  <span class="detail">
                    {{ c.quantite }} + {{ c.bonus }} bonus
                    <template v-if="c.code_affiche"> · bon {{ c.code_affiche }}</template>
                  </span>
                </div>
                <div class="droite">
                  <span class="total">{{ c.total }}</span>
                  <ion-button
                    v-if="peutCharger && c.code"
                    size="small"
                    class="bouton-principal petit"
                    :data-test="`charger-${c.id_chargement}`"
                    @click="router.push(`/onglets/revendeurs/charger/${c.code}`)"
                    >Charger</ion-button
                  >
                </div>
              </li>
            </ul>
          </div>

          <!-- ── Retours à faire ── -->
          <div class="carte" data-test="retours">
            <div class="carte-titre">
              <ion-icon :icon="arrowDownCircleOutline" />
              Retours à faire
              <span class="compte orange">{{ liste.retours_a_faire.length }}</span>
            </div>
            <p v-if="!liste.retours_a_faire.length" class="vide">Aucun retour en attente.</p>
            <ul v-else class="lignes">
              <li v-for="r in liste.retours_a_faire" :key="r.id_journee" :data-test="`retour-${r.id_journee}`">
                <span class="avatar orange">{{ initiales(r.revendeur) }}</span>
                <div class="texte">
                  <span class="nom">{{ r.revendeur }}</span>
                  <span class="detail">
                    Journée clôturée<template v-if="r.cloture_par === 'gestionnaire'">
                      par le gestionnaire (secours)</template
                    >
                  </span>
                  <span v-if="retardRetour(r.date, liste.date)" class="retard" data-test="retard">
                    En retard ({{ retardRetour(r.date, liste.date) }})
                  </span>
                </div>
                <div class="droite">
                  <ion-button
                    v-if="peutRetour"
                    size="small"
                    class="bouton-principal petit"
                    :data-test="`faire-retour-${r.id_journee}`"
                    @click="router.push(`/onglets/revendeurs/retour/${r.id_journee}`)"
                    >Retour</ion-button
                  >
                </div>
              </li>
            </ul>
          </div>

          <!-- ── Chargés (en tournée) ── -->
          <div class="carte" data-test="charges">
            <div class="carte-titre">
              <ion-icon :icon="bicycleOutline" />
              En tournée
              <span class="compte vert">{{ liste.charges.length }}</span>
            </div>
            <p v-if="!liste.charges.length" class="vide">Aucun revendeur chargé pour l'instant.</p>
            <ul v-else class="lignes">
              <li v-for="c in liste.charges" :key="c.id_journee" :data-test="`charge-${c.id_journee}`">
                <span class="avatar vert">{{ initiales(c.revendeur) }}</span>
                <div class="texte">
                  <span class="nom">{{ c.revendeur }}</span>
                  <span class="detail">Chargé {{ c.charge }} + {{ c.bonus }} bonus · vendu {{ c.vendu }}</span>
                  <div class="jauge" aria-hidden="true">
                    <div class="jauge-vendu" :style="{ width: partVendue(c) + '%' }" />
                  </div>
                </div>
                <div class="droite">
                  <span class="total">{{ c.reste_a_vendre }}</span>
                  <span class="sous">à vendre</span>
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
import {
  IonButton,
  IonContent,
  IonIcon,
  IonPage,
  IonRefresher,
  IonLabel,
  IonRefresherContent,
  IonSegment,
  IonSegmentButton,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  arrowDownCircleOutline,
  arrowUpCircleOutline,
  bicycleOutline,
  cloudOfflineOutline,
  eyeOutline,
  scanOutline,
} from 'ionicons/icons';
import { computed, nextTick, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import ListeTournees from '@/components/ListeTournees.vue';
import { messageErreur } from '@/services/http';
import { retardRetour } from '@/services/regles';
import { listeDuJour, type Charge, type ListeDuJour } from '@/services/revendeurs';
import { listeSorties, type ListeSorties } from '@/services/sorties';
import { aLeDroit } from '@/services/session';

const router = useRouter();
const route = useRoute();
const partie = ref<'revendeurs' | 'tournees' | 'sorties'>('revendeurs');
const sorties = ref<ListeSorties | null>(null);
const peutSorties = computed(() => aLeDroit('sorties.charger') || aLeDroit('sorties.retour'));
const listeTournees = ref<InstanceType<typeof ListeTournees> | null>(null);
const peutTournees = computed(() => aLeDroit('stock.scanner'));
const liste = ref<ListeDuJour | null>(null);
const chargement = ref(false);
const erreur = ref('');

const peutCharger = computed(() => aLeDroit('journees_revendeur.charger'));
const peutRetour = computed(() => aLeDroit('journees_revendeur.retour'));

const initiales = (nom: string) =>
  nom
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((m) => m[0].toUpperCase())
    .join('') || '?';

const partVendue = (c: Charge) => (c.charge > 0 ? Math.min(100, Math.round((c.vendu / c.charge) * 100)) : 0);

function dateLongue(d: string): string {
  const date = new Date(`${d}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? d
    : date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

async function charger() {
  if (partie.value === 'tournees') {
    await nextTick();
    await listeTournees.value?.charger();
    return;
  }
  chargement.value = true;
  erreur.value = '';
  if (partie.value === 'sorties') {
    try {
      sorties.value = await listeSorties();
    } catch (e) {
      erreur.value = messageErreur(e);
    } finally {
      chargement.value = false;
    }
    return;
  }
  try {
    liste.value = await listeDuJour();
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    chargement.value = false;
  }
}

async function rafraichir(evenement: CustomEvent) {
  await charger();
  (evenement.target as HTMLIonRefresherElement).complete();
}

onIonViewWillEnter(() => {
  // ?partie=tournees (retour de l'écran d'une tournée) : ouvre directement les tournées
  if (route.query.partie === 'tournees') partie.value = 'tournees';
  if (route.query.partie === 'sorties') partie.value = 'sorties';
  charger();
});
</script>

<style scoped>
.marge {
  margin: 0 16px 12px;
}
.parties {
  padding: 10px 16px 0;
  background: var(--bamti-degrade-horizontal);
}
.parties ion-segment {
  --background: rgba(255, 255, 255, 0.18);
}
.parties ion-segment-button {
  --color: rgba(255, 255, 255, 0.85);
  --color-checked: var(--bamti-indigo);
  --indicator-color: #fff;
  font-weight: 700;
  text-transform: none;
}
.bouton-scan {
  --background: #fff;
  --color: var(--bamti-indigo);
  --border-radius: 999px;
  --box-shadow: none;
  margin-top: 12px;
  font-weight: 700;
  text-transform: none;
}
.compte {
  margin-left: auto;
  min-width: 26px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 800;
  text-align: center;
}
.compte.bleu {
  background: rgba(10, 127, 201, 0.12);
  color: var(--bamti-bleu);
}
.compte.orange {
  background: #fff3dc;
  color: #8a5d00;
}
.compte.vert {
  background: rgba(22, 163, 106, 0.12);
  color: var(--ion-color-success);
}
.vide {
  color: var(--bamti-texte-doux);
  font-size: 0.9rem;
  margin: 4px 0;
}
.lignes {
  list-style: none;
  margin: 0;
  padding: 0;
}
.lignes li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--bamti-bord);
}
.lignes li:last-child {
  border-bottom: 0;
  padding-bottom: 2px;
}
.avatar {
  width: 42px;
  height: 42px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 0.95rem;
  flex-shrink: 0;
}
.avatar.bleu {
  background: rgba(10, 127, 201, 0.12);
  color: var(--bamti-bleu);
}
.avatar.orange {
  background: #fff3dc;
  color: #a06b00;
}
.avatar.vert {
  background: rgba(22, 163, 106, 0.12);
  color: var(--ion-color-success);
}
.texte {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.nom {
  font-weight: 700;
}
.detail {
  font-size: 0.82rem;
  color: var(--bamti-texte-doux);
}
.retard {
  align-self: flex-start;
  margin-top: 4px;
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
  background: rgba(220, 60, 70, 0.12);
  color: var(--ion-color-danger);
  padding: 2px 8px;
  border-radius: 6px;
}
.droite {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.total {
  font-size: 1.25rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.sous {
  font-size: 0.72rem;
  color: var(--bamti-texte-doux);
}
ion-button.petit {
  --padding-start: 14px;
  --padding-end: 14px;
  height: 34px;
  margin: 0;
}
.jauge {
  height: 6px;
  border-radius: 999px;
  background: rgba(22, 163, 106, 0.14);
  margin-top: 6px;
  overflow: hidden;
}
.jauge-vendu {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #16a36a, #2fd08c);
}
.squelette-carte {
  display: grid;
  gap: 12px;
}
.squelette {
  height: 54px;
  border-radius: 12px;
  background: linear-gradient(90deg, #eef2f7 25%, #f7f9fc 50%, #eef2f7 75%);
  background-size: 200% 100%;
  animation: brille 1.2s infinite;
}
@keyframes brille {
  to {
    background-position: -200% 0;
  }
}
</style>
