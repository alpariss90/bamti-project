<template>
  <!-- Feuilles de tournée à charger et à rentrer (Étape 3, fonctionnalité 6) — partie « Tournées » de l'onglet Livraisons -->
  <div>
    <div v-if="erreur" class="marge">
      <div class="message erreur" data-test="erreur-tournees">
        <ion-icon :icon="cloudOfflineOutline" />
        <span>{{ erreur }}</span>
      </div>
      <ion-button expand="block" fill="outline" class="bouton-secondaire" @click="charger">Réessayer</ion-button>
    </div>

    <template v-if="liste">
      <div v-for="partie in PARTIES" :key="partie.cle" class="carte" :data-test="`tournees-${partie.cle}`">
        <div class="carte-titre">
          <ion-icon :icon="partie.icone" />
          {{ partie.titre }}
          <span class="compte" :class="partie.couleur">{{ liste[partie.cle].length }}</span>
        </div>
        <p v-if="!liste[partie.cle].length" class="vide">{{ partie.vide }}</p>
        <ul v-else class="lignes">
          <li
            v-for="t in liste[partie.cle]"
            :key="t.code"
            :data-test="`tournee-${t.code}`"
            @click="router.push(`/onglets/revendeurs/tournee/${t.code}`)"
          >
            <span class="avatar" :class="partie.couleur"><ion-icon :icon="carOutline" /></span>
            <div class="texte">
              <span class="nom"
                >{{ t.livreur }}<template v-if="t.immatriculation"> · {{ t.immatriculation }}</template></span
              >
              <span class="detail">
                Feuille {{ t.code_affiche }} · {{ t.type === 'reservation' ? 'réservations' : 'commandes' }} ·
                {{ t.clients }} client(s)
              </span>
              <span v-if="t.en_retard" class="retard" data-test="en-retard">En retard ({{ dateCourte(t.date) }})</span>
            </div>
            <div class="droite">
              <span class="total">{{ formaterNombre(t.sachets) }}</span>
              <span class="sous">sachets</span>
            </div>
          </li>
        </ul>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { IonButton, IonIcon } from '@ionic/vue';
import { arrowDownCircleOutline, arrowUpCircleOutline, carOutline, cloudOfflineOutline } from 'ionicons/icons';
import { ref } from 'vue';
import { useRouter } from 'vue-router';

import { messageErreur } from '@/services/http';
import { formaterNombre } from '@/services/stock';
import { listeTournees, type ListeTournees } from '@/services/tournees';

const PARTIES = [
  {
    cle: 'a_charger' as const,
    titre: 'À charger',
    icone: arrowUpCircleOutline,
    couleur: 'bleu',
    vide: 'Aucune feuille à charger.',
  },
  {
    cle: 'a_rentrer' as const,
    titre: 'À rentrer',
    icone: arrowDownCircleOutline,
    couleur: 'orange',
    vide: 'Aucune tournée en cours.',
  },
];

const router = useRouter();
const liste = ref<ListeTournees | null>(null);
const erreur = ref('');

const dateCourte = (d: string) => String(d).slice(0, 10).split('-').reverse().slice(0, 2).join('/');

async function charger() {
  erreur.value = '';
  try {
    liste.value = await listeTournees();
  } catch (e) {
    erreur.value = messageErreur(e);
  }
}

defineExpose({ charger });
</script>

<style scoped>
.marge {
  margin: 0 16px 12px;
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
.compte.bleu,
.avatar.bleu {
  background: rgba(10, 127, 201, 0.12);
  color: var(--bamti-bleu);
}
.compte.orange,
.avatar.orange {
  background: #fff3dc;
  color: #a06b00;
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
  cursor: pointer;
}
.lignes li:last-child {
  border-bottom: 0;
}
.avatar {
  width: 42px;
  height: 42px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  font-size: 1.3rem;
  flex-shrink: 0;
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
  font-size: 0.8rem;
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
}
.total {
  font-size: 1.2rem;
  font-weight: 800;
}
.sous {
  font-size: 0.72rem;
  color: var(--bamti-texte-doux);
}
</style>
