<template>
  <ion-page>
    <en-tete titre="Accueil" />
    <ion-content>
      <ion-refresher slot="fixed" @ionRefresh="rafraichir($event)">
        <ion-refresher-content />
      </ion-refresher>

      <div class="bandeau">
        <h2>{{ salutation }}, {{ prenom }}</h2>
        <p>{{ dateDuJour }}</p>
      </div>

      <!-- Stock du moment -->
      <div class="carte stock" data-test="carte-stock">
        <div class="carte-titre">
          <ion-icon :icon="waterOutline" />
          Stock d'eau en ce moment
          <ion-spinner v-if="chargement" name="dots" class="mini-chargement" />
        </div>

        <div v-if="erreur" class="message erreur" data-test="erreur-stock">
          <ion-icon :icon="cloudOfflineOutline" />
          <span>{{ erreur }}</span>
        </div>
        <div v-if="stockLe" class="message info" data-test="stock-garde">
          <ion-icon :icon="cloudOfflineOutline" />
          <span>Pas de réseau : dernier chiffre connu, au {{ heure(stockLe) }}.</span>
        </div>

        <template v-if="stock">
          <div class="principal" data-test="stock">
            <span class="libelle">Disponibles</span>
            <span class="grand" :class="{ negatif: stock.disponible < 0 }">{{ formaterNombre(stock.disponible) }}</span>
            <span class="unite">sachets</span>
          </div>
          <div class="jauge" aria-hidden="true">
            <div class="jauge-engage" :style="{ width: partEngagee + '%' }" />
          </div>
          <div class="details">
            <div>
              <span class="point bleu" />
              <span class="valeur">{{ formaterNombre(stock.physique) }}</span>
              <span class="libelle">à l'usine</span>
            </div>
            <div>
              <span class="point indigo" />
              <span class="valeur">{{ formaterNombre(stock.engage) }}</span>
              <span class="libelle">réservés par les bons</span>
            </div>
          </div>
        </template>
        <div v-else-if="chargement" class="squelette" />
      </div>

      <!-- Raccourcis selon les droits -->
      <h3 class="section">Actions rapides</h3>
      <div class="raccourcis">
        <button
          v-for="r in raccourcis"
          :key="r.titre"
          class="raccourci"
          type="button"
          :data-test="`raccourci-${r.onglet}`"
          @click="aller(r.chemin)"
        >
          <span class="pastille" :class="r.couleur"><ion-icon :icon="r.icone" /></span>
          <span class="titre">{{ r.titre }}</span>
          <span class="sous-titre">{{ r.texte }}</span>
        </button>
      </div>

      <!-- Mes opérations du jour : mouvements de stock saisis par la personne connectée -->
      <div class="carte" data-test="mes-operations">
        <div class="carte-titre">
          <ion-icon :icon="listOutline" />
          Mes opérations du jour
          <span v-if="lignes.length" class="compte">{{ lignes.length }}</span>
        </div>
        <div v-if="erreurOperations" class="message erreur">
          <ion-icon :icon="cloudOfflineOutline" />
          <span
            >{{ erreurOperations
            }}<template v-if="lignes.length"> Ci-dessous : les opérations du téléphone.</template></span
          >
        </div>
        <div v-if="!lignes.length && !erreurOperations" class="vide">
          <ion-icon :icon="documentTextOutline" />
          <p>Aucune opération aujourd'hui pour l'instant.</p>
        </div>
        <ul v-if="lignes.length" class="operations">
          <li v-for="o in lignes" :key="o.uuid" :data-test="`operation-${o.type}`">
            <span class="pastille petite" :class="couleurOperation(o.type)">
              <ion-icon :icon="iconeOperation(o.type)" />
            </span>
            <div class="op-texte">
              <span class="op-titre">{{ libelleMouvement(o.type) }} · {{ o.quantite }} sachet(s)</span>
              <span class="op-detail"
                >{{ heure(o.date) }}<template v-if="o.detail"> · {{ o.detail }}</template></span
              >
              <span v-if="o.etat === 'refusee'" class="op-refus" data-test="refus">
                Refusée : {{ o.message }}
                <button type="button" class="lien" data-test="retirer-refus" @click="retirerRefus(o.uuid)">
                  Retirer de la liste
                </button>
              </span>
            </div>
            <span class="etat" :class="o.etat" :data-test="`etat-${o.etat}`">{{ LIBELLE_ETAT[o.etat] }}</span>
          </li>
        </ul>
      </div>
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import {
  IonContent,
  IonIcon,
  IonPage,
  IonRefresher,
  IonRefresherContent,
  IonSpinner,
  onIonViewWillEnter,
} from '@ionic/vue';
import {
  addCircleOutline,
  carOutline,
  cloudOfflineOutline,
  cubeOutline,
  arrowDownOutline,
  arrowUpOutline,
  clipboardOutline,
  documentTextOutline,
  trashOutline,
  listOutline,
  peopleOutline,
  qrCodeOutline,
  waterOutline,
} from 'ionicons/icons';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import EnTete from '@/components/EnTete.vue';
import { confirmer } from '@/services/confirmer';
import { file, retirerDeLaListe, type OperationLocale } from '@/services/file';
import { messageErreur } from '@/services/http';
import { ongletPermis } from '@/services/onglets';
import { session } from '@/services/session';
import { mesOperations, type Operation } from '@/services/bons';
import { heure, libelleMouvement } from '@/services/regles';
import { actualiserCompteur } from '@/services/revendeurs';
import { formaterNombre, lireStockOuGarde, type StockDuMoment } from '@/services/stock';

const router = useRouter();
const stock = ref<StockDuMoment | null>(null);
const stockLe = ref(''); // hors ligne : heure du dernier chiffre connu
const operations = ref<Operation[]>([]);
const erreurOperations = ref('');
const erreur = ref('');
const chargement = ref(false);

const prenom = computed(() => (session.user?.nom || session.user?.login || '').split(' ')[0]);
const salutation = computed(() => (new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir'));
const dateDuJour = computed(() => {
  const d = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return d.charAt(0).toUpperCase() + d.slice(1);
});

// Part du stock physique réservée par les bons (jauge)
const partEngagee = computed(() => {
  if (!stock.value || stock.value.physique <= 0) return stock.value && stock.value.engage > 0 ? 100 : 0;
  return Math.min(100, Math.round((stock.value.engage / stock.value.physique) * 100));
});

const TOUS_RACCOURCIS = [
  {
    onglet: 'scanner',
    titre: 'Scanner',
    texte: 'Lire un bon',
    icone: qrCodeOutline,
    couleur: 'bleu',
    chemin: '/onglets/scanner',
  },
  {
    onglet: 'revendeurs',
    titre: 'Revendeurs',
    texte: 'Chargements, retours',
    icone: peopleOutline,
    couleur: 'indigo',
    chemin: '/onglets/revendeurs',
  },
  {
    onglet: 'stock',
    titre: 'Stock',
    texte: 'Production, pertes',
    icone: cubeOutline,
    couleur: 'vert',
    chemin: '/onglets/stock',
  },
];
const raccourcis = computed(() => TOUS_RACCOURCIS.filter((r) => ongletPermis(r.onglet, session.droits)));

function aller(chemin: string) {
  router.push(chemin);
}

async function chargerOperations() {
  erreurOperations.value = '';
  try {
    operations.value = await mesOperations();
  } catch (e) {
    erreurOperations.value = messageErreur(e);
  }
}

async function charger() {
  chargement.value = true;
  erreur.value = '';
  try {
    const r = await lireStockOuGarde();
    stock.value = r.stock;
    stockLe.value = r.le;
  } catch (e) {
    erreur.value = messageErreur(e);
  } finally {
    chargement.value = false;
  }
  await chargerOperations();
}

const ICONES_OPERATION: Record<string, string> = {
  enlevement: arrowUpOutline,
  retour: arrowDownOutline,
  perte: trashOutline,
  ajustement: clipboardOutline,
  production: addCircleOutline,
  depart_tournee: carOutline,
  retour_tournee: carOutline,
};
const COULEURS_OPERATION: Record<string, string> = {
  enlevement: 'bleu',
  retour: 'vert',
  perte: 'rouge',
  ajustement: 'indigo',
  production: 'vert',
  depart_tournee: 'indigo',
  retour_tournee: 'vert',
};
// ── Lignes de « Mes opérations » : celles du téléphone (en attente, refusées), puis celles du serveur ──
type Etat = 'envoye' | 'anomalie' | 'telephone' | 'refusee';
interface Ligne {
  uuid: string;
  type: string;
  quantite: number;
  date: string;
  detail: string;
  etat: Etat;
  message?: string;
}
const LIBELLE_ETAT: Record<Etat, string> = {
  envoye: 'Envoyé',
  anomalie: 'Anomalie',
  telephone: 'Sur le téléphone',
  refusee: 'Refusée',
};
const TYPE_MOUVEMENT: Record<string, string> = { enlever: 'enlevement', retourner: 'retour' };

const ligneLocale = (o: OperationLocale): Ligne => ({
  uuid: o.uuid,
  type: TYPE_MOUVEMENT[o.type] || o.type,
  quantite: o.quantite,
  date: o.date_operation,
  detail: o.beneficiaire || o.code_affiche || o.motif || o.observation || '',
  etat: o.statut === 'refusee' ? 'refusee' : 'telephone',
  message: o.message,
});

const lignes = computed<Ligne[]>(() => {
  const locales = file.operations.filter((o) => o.id_user === session.user?.id).map(ligneLocale);
  const dejaLa = new Set(locales.map((l) => l.uuid));
  const serveur = operations.value
    .filter((o) => !dejaLa.has(o.uuid))
    .map<Ligne>((o) => ({
      uuid: o.uuid,
      type: o.type,
      quantite: o.quantite,
      date: o.date_operation,
      detail: o.tournee
        ? `feuille ${o.tournee.code_affiche}${o.motif ? ` · ${o.motif}` : ''}`
        : o.bon
          ? o.bon.beneficiaire || o.bon.code_affiche
          : o.motif || '',
      etat: o.anomalie ? 'anomalie' : 'envoye',
    }));
  return [...locales.reverse(), ...serveur];
});

// Après un envoi automatique, la liste du serveur montre les opérations reçues
watch(
  () => file.dernierEnvoi,
  () => chargerOperations(),
);

async function retirerRefus(uuid: string) {
  const ok = await confirmer(
    'Retirer de la liste',
    'Cette opération a été refusée par le serveur : elle ne sera pas envoyée. Signalez-la au gestionnaire. La retirer de la liste ?',
    'Retirer',
  );
  if (ok) retirerDeLaListe(uuid);
}

const iconeOperation = (type: string) => ICONES_OPERATION[type] || listOutline;
const couleurOperation = (type: string) => COULEURS_OPERATION[type] || 'bleu';

async function rafraichir(evenement: CustomEvent) {
  await charger();
  (evenement.target as HTMLIonRefresherElement).complete();
}

onIonViewWillEnter(() => {
  charger();
  actualiserCompteur();
});
</script>

<style scoped>
.stock {
  margin-top: 0;
}
.mini-chargement {
  margin-left: auto;
  width: 20px;
  height: 20px;
  color: var(--bamti-bleu);
}
.principal {
  display: flex;
  flex-direction: column;
}
.principal .libelle {
  font-size: 0.85rem;
  color: var(--bamti-texte-doux);
}
.grand {
  font-size: 2.6rem;
  font-weight: 800;
  line-height: 1.1;
  background: var(--bamti-degrade);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.grand.negatif {
  background: none;
  color: var(--ion-color-danger);
}
.unite {
  font-size: 0.85rem;
  color: var(--bamti-texte-doux);
}
.jauge {
  height: 10px;
  border-radius: 999px;
  background: rgba(10, 127, 201, 0.16);
  margin: 16px 0 14px;
  overflow: hidden;
}
.jauge-engage {
  height: 100%;
  border-radius: 999px;
  background: var(--bamti-indigo);
  transition: width 0.6s ease;
}
.details {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.details > div {
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 8px;
  align-items: center;
}
.point {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  grid-row: span 2;
}
.point.bleu {
  background: rgba(10, 127, 201, 0.5);
}
.point.indigo {
  background: var(--bamti-indigo);
}
.details .valeur {
  font-weight: 700;
  font-size: 1.1rem;
}
.details .libelle {
  font-size: 0.78rem;
  color: var(--bamti-texte-doux);
}
.squelette {
  height: 120px;
  border-radius: 12px;
  background: linear-gradient(90deg, #eef2f7 25%, #f6f8fb 50%, #eef2f7 75%);
  background-size: 200% 100%;
  animation: brille 1.2s infinite;
}
@keyframes brille {
  to {
    background-position: -200% 0;
  }
}
.section {
  margin: 8px 20px 10px;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.8px;
  text-transform: uppercase;
  color: var(--bamti-texte-doux);
}
.raccourcis {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin: 0 16px 16px;
}
.raccourci {
  background: var(--bamti-carte);
  border: 0;
  border-radius: var(--bamti-rayon);
  box-shadow: var(--bamti-ombre);
  padding: 14px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-family: inherit;
  color: var(--bamti-texte);
  cursor: pointer;
  transition: transform 0.12s ease;
}
.raccourci:active {
  transform: scale(0.96);
}
.raccourci .titre {
  font-weight: 700;
  font-size: 0.9rem;
}
.raccourci .sous-titre {
  font-size: 0.72rem;
  color: var(--bamti-texte-doux);
  text-align: center;
}
.vide {
  text-align: center;
  color: var(--bamti-texte-doux);
  padding: 8px 12px 4px;
}
.vide ion-icon {
  font-size: 2.2rem;
  color: #c3cfdd;
}
.compte {
  margin-left: auto;
  background: rgba(10, 127, 201, 0.12);
  color: var(--bamti-bleu);
  border-radius: 999px;
  padding: 1px 9px;
  font-size: 0.78rem;
  letter-spacing: 0;
}
.operations {
  list-style: none;
  margin: 0;
  padding: 0;
}
.operations li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--bamti-bord);
}
.operations li:last-child {
  border-bottom: 0;
}
.pastille.petite {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  font-size: 1.1rem;
}
.op-texte {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.op-titre {
  font-weight: 700;
  font-size: 0.95rem;
}
.op-detail {
  font-size: 0.8rem;
  color: var(--bamti-texte-doux);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.etat {
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  padding: 4px 8px;
  border-radius: 8px;
  flex-shrink: 0;
}
.etat.envoye {
  background: #e7f7f0;
  color: #0f7a4f;
}
.etat.anomalie {
  background: #fff6e2;
  color: #8a5d00;
}
.etat.telephone {
  background: #fff1d6;
  color: #a35f00;
}
.etat.refusee {
  background: #fdecee;
  color: var(--ion-color-danger);
}
.op-refus {
  display: block;
  font-size: 0.78rem;
  color: var(--ion-color-danger);
  margin-top: 2px;
}
.lien {
  border: 0;
  background: none;
  padding: 0;
  margin-left: 4px;
  color: var(--bamti-bleu);
  font-family: inherit;
  font-size: 0.78rem;
  font-weight: 700;
  text-decoration: underline;
}
.vide p {
  margin: 6px 0 0;
  font-size: 0.88rem;
}
</style>
