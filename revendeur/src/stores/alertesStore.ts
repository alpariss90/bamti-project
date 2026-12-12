// Alertes du revendeur (correction G1) : message quand le gestionnaire a rejeté une vente ou un versement refusé.
// Gardées sur le téléphone (clé bamti_alertes) ; « Ma journée » affiche les non lues puis la liste du jour.
import { reactive } from 'vue';
import { authStore } from '@/stores/auth';

const CLE = 'bamti_alertes';

export interface Alerte {
  id: string;
  user?: number | null; // revendeur concerné (tablette partagée, 2026-12-12) ; absent : alerte d'avant, montrée à tous
  date: string; // AAAA-MM-JJ
  texte: string;
  lue: boolean;
}

const dateDuJour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const etatAlertes = reactive({ liste: [] as Alerte[], userId: null as number | null });

// Alertes du revendeur connecté (tablette partagée : celles d'un autre revendeur ne sont pas montrées)
const connecte = () => authStore.state.user?.id ?? etatAlertes.userId;
const miennes = () => etatAlertes.liste.filter((a) => a.user === undefined || a.user === null || a.user === connecte());

function ecrire(): void {
  try {
    localStorage.setItem(CLE, JSON.stringify(etatAlertes.liste));
  } catch (_e) {
    // stockage indisponible : les alertes restent en mémoire
  }
}

export const alertesStore = {
  state: etatAlertes,

  hydrate(userId: number | null = etatAlertes.userId): void {
    etatAlertes.userId = userId;
    try {
      etatAlertes.liste = JSON.parse(localStorage.getItem(CLE) || '[]');
    } catch (_e) {
      etatAlertes.liste = [];
    }
  },

  // id : identifiant de l'élément (une seule alerte par élément rejeté)
  ajouter(id: string, texte: string, quand = new Date()): void {
    if (etatAlertes.liste.some((a) => a.id === id)) return;
    // On ne garde que les 30 derniers jours
    const limite = dateDuJour(new Date(quand.getTime() - 30 * 86400000));
    etatAlertes.liste = [...etatAlertes.liste.filter((a) => a.date >= limite), { id, user: connecte(), date: dateDuJour(quand), texte, lue: false }];
    ecrire();
  },

  nonLues(): Alerte[] {
    return miennes().filter((a) => !a.lue);
  },

  marquerLues(): void {
    const ids = new Set(miennes().map((a) => a.id));
    etatAlertes.liste = etatAlertes.liste.map((a) => (ids.has(a.id) ? { ...a, lue: true } : a));
    ecrire();
  },

  duJour(aujourdhui = dateDuJour()): Alerte[] {
    return miennes().filter((a) => a.date === aujourdhui);
  },
};
