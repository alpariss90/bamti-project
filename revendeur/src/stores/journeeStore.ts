// Journée du revendeur (Étape 1 bis) côté téléphone : dernier état connu (gardé en mémoire pour le hors ligne),
// décision « peut-il vendre et combien ? », demande, clôture (envoi d'abord), remise d'argent.
// Le serveur reste la dernière barrière (refus à la synchronisation) ; ici on prévient le revendeur tout de suite.
import { reactive } from 'vue';
import { mobileDataService } from '@/services/mobileDataService';
import { dataStore } from '@/stores/dataStore';
import { commandesStore } from '@/stores/commandesStore';
import { genererUuid } from '@/services/uuid';
import type { EtatJournee } from '@/types/data';

const CLE_CACHE = 'bamti_journee_etat';

// Date du jour du téléphone, AAAA-MM-JJ (heure locale, pas UTC)
export function dateDuJour(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const dateFR = (d: string) => d.split('-').reverse().join('/');

export const etatJournee = reactive({
  etat: null as EtatJournee | null,
  majLe: null as string | null, // heure de la dernière mise à jour depuis le serveur
  enCours: false,
  uuidDemande: null as string | null, // gardé tant que la demande n'est pas confirmée (renvoi sans doublon)
});

function lireCache(): void {
  try {
    const brut = localStorage.getItem(CLE_CACHE);
    if (!brut) return;
    const { etat, majLe } = JSON.parse(brut);
    etatJournee.etat = etat;
    etatJournee.majLe = majLe;
  } catch (_e) {
    // cache illisible : on attendra le serveur
  }
}

function ecrireCache(): void {
  try {
    localStorage.setItem(CLE_CACHE, JSON.stringify({ etat: etatJournee.etat, majLe: etatJournee.majLe }));
  } catch (_e) {
    // stockage indisponible : l'état reste en mémoire
  }
}

function noter(etat: EtatJournee): EtatJournee {
  etatJournee.etat = etat;
  etatJournee.majLe = new Date().toISOString();
  ecrireCache();
  return etat;
}

// Sachets vendus aujourd'hui d'après le téléphone (ventes envoyées ET encore sur le téléphone)
export function venduSurLeTelephone(userId: number | undefined, date = dateDuJour()): number {
  return dataStore.state.ventes
    .filter((v) => v.date_vente === date && (userId === undefined || v.user === userId))
    .reduce((s, v) => s + Number(v.quantite), 0);
}

// Argent encaissé un jour d'après le téléphone : tous les versements datés de ce jour (vente payée en totalité,
// première tranche d'une vente échelonnée, versements suivants, anciennes ventes à crédit), envoyés ou non.
// C'est l'argent que le revendeur a en poche tant qu'il ne l'a pas remis.
export function encaisseSurLeTelephone(userId: number | undefined, date = dateDuJour()): { total: number; nonEnvoye: number } {
  const ventesDuRevendeur = new Set(
    dataStore.state.ventes.filter((v) => userId === undefined || v.user === userId).map((v) => v.id)
  );
  const versements = dataStore.state.paiements.filter((p) => p.date === date && ventesDuRevendeur.has(p.id_vente));
  const arrondi = (n: number) => Math.round(n * 100) / 100;
  return {
    total: arrondi(versements.reduce((s, p) => s + Number(p.montant), 0)),
    nonEnvoye: arrondi(versements.filter((p) => p.statut === 'telephone').reduce((s, p) => s + Number(p.montant), 0)),
  };
}

export interface DecisionVente {
  permis: boolean;
  reste: number;
  motif: string | null;
}

// Peut-il vendre (et combien) ? Fonction pure : état connu + ventes du jour sur le téléphone.
// Chargé connu → vente possible même hors ligne, dans la limite du reste (chargé − vendu − réservé sur le téléphone).
// reserve : sachets réservés par les commandes prises en charge (commandes livrées par les revendeurs).
export function decisionVente(etat: EtatJournee | null, vendu: number, quantite?: number, aujourdhui = dateDuJour(), reserve = 0): DecisionVente {
  const refus = (motif: string): DecisionVente => ({ permis: false, reste: 0, motif });
  if (!etat || etat.date !== aujourdhui) {
    return refus('État de la journée inconnu : connectez-vous à Internet pour le mettre à jour (page « Ma journée »).');
  }
  if (etat.journee.statut !== 'ouverte') return refus('Journée clôturée : plus aucune vente aujourd’hui.');
  const c = etat.chargement;
  if (!c || c.statut === 'annulee') return refus('Faites d’abord votre demande de sachets (page « Ma journée »).');
  if (c.statut === 'demandee') return refus('Votre demande attend la validation du gestionnaire.');
  if (c.statut === 'validee') return refus('En attente du chargement au magasin : présentez votre bon.');

  const reste = Math.max(etat.charge - vendu - reserve, 0);
  if (quantite !== undefined && quantite > reste) {
    const dont = reserve > 0 ? ` (${reserve} réservés pour vos commandes)` : '';
    return { permis: false, reste, motif: `Il ne reste que ${reste} sachet(s) à vendre sur votre chargement${dont}.` };
  }
  return { permis: reste > 0, reste, motif: reste > 0 ? null : 'Tout votre chargement est vendu.' };
}

// Un versement est-il permis ? Seulement refusé si la journée est connue comme clôturée.
export function versementPermis(etat: EtatJournee | null, aujourdhui = dateDuJour()): DecisionVente {
  if (etat && etat.date === aujourdhui && etat.journee.statut !== 'ouverte') {
    return { permis: false, reste: 0, motif: 'Journée clôturée : plus aucun encaissement aujourd’hui.' };
  }
  return { permis: true, reste: 0, motif: null };
}

// Ce qui reste sur le téléphone (à envoyer avant de clôturer)
const resteAEnvoyer = () => dataStore.state.pendingVentes.length + dataStore.state.pendingPaiements.length;

export const journeeStore = {
  state: etatJournee,

  hydrate(): void {
    lireCache();
  },

  async rafraichir(token: string, date?: string): Promise<EtatJournee> {
    const r = await mobileDataService.journee(token, date);
    return date && date !== dateDuJour() ? r.data : noter(r.data);
  },

  async demander(token: string, quantite: number): Promise<EtatJournee> {
    if (!Number.isInteger(quantite) || quantite <= 0) throw new Error('La quantité demandée doit être un nombre entier positif.');
    // Même uuid tant que la demande n'est pas confirmée : un renvoi après coupure ne crée pas de doublon
    if (!etatJournee.uuidDemande) etatJournee.uuidDemande = genererUuid();
    const r = await mobileDataService.demander(token, quantite, etatJournee.uuidDemande);
    etatJournee.uuidDemande = null;
    return noter(r.data);
  },

  async modifierDemande(token: string, quantite: number): Promise<EtatJournee> {
    if (!Number.isInteger(quantite) || quantite <= 0) throw new Error('La quantité demandée doit être un nombre entier positif.');
    return noter((await mobileDataService.modifierDemande(token, quantite)).data);
  },

  async annulerDemande(token: string): Promise<EtatJournee> {
    return noter((await mobileDataService.annulerDemande(token)).data);
  },

  // Clôture : connexion obligatoire ; tout ce qui reste sur le téléphone est envoyé d'abord.
  // Un élément refusé arrête la clôture (le revendeur voit le motif).
  async cloturer(
    token: string,
    corps: { date?: string; id_destinataire?: number | null; montant?: number; commentaire?: string },
    enLigne = () => navigator.onLine
  ): Promise<EtatJournee> {
    if (!enLigne()) throw new Error('Connectez-vous à Internet pour clôturer votre journée.');
    // Argent en poche d'après le téléphone (tout sera envoyé avant la clôture)
    const encaisse = encaisseSurLeTelephone(undefined, corps.date || dateDuJour()).total;
    if (corps.montant !== undefined && corps.montant < encaisse && !String(corps.commentaire || '').trim()) {
      throw new Error('Vous remettez moins que l’argent encaissé : expliquez l’écart dans le commentaire.');
    }
    const envoi = await dataStore.syncPendingData(token, { exclureClientsSansVente: true });
    if (envoi.errors.length) throw new Error(`Clôture arrêtée, un envoi a été refusé : ${envoi.errors.join(' | ')}`);
    // Correction G1 : un refus qui attend la décision du gestionnaire bloque la clôture
    const refusees = dataStore.getRefuseesCount();
    if (refusees > 0) {
      throw new Error(`Clôture impossible : ${refusees} vente(s) ou versement(s) refusé(s) attend(ent) la décision du gestionnaire. Appelez-le (il décide sur le web, page « Envois refusés »).`);
    }
    if (resteAEnvoyer() > 0) throw new Error('Des ventes ou des versements n’ont pas pu être envoyés : réessayez la clôture.');
    const r = await mobileDataService.cloturer(token, corps);
    return corps.date && corps.date !== dateDuJour() ? r.data : noter(r.data);
  },

  async annulerRemise(token: string, date?: string): Promise<EtatJournee> {
    const r = await mobileDataService.annulerRemise(token, date);
    return date && date !== dateDuJour() ? r.data : noter(r.data);
  },

  async renvoyerRemise(token: string, corps: { date?: string; id_destinataire: number; montant: number; commentaire?: string }): Promise<EtatJournee> {
    const r = await mobileDataService.renvoyerRemise(token, corps);
    return corps.date && corps.date !== dateDuJour() ? r.data : noter(r.data);
  },

  // Sachets réservés par les commandes prises : la liste des commandes si elle est plus récente que l'état du jour
  reserveCommandes(userId: number | undefined): number {
    const locale = commandesStore.reserveLocale(userId);
    const majCommandes = commandesStore.state.majLe;
    const majJournee = etatJournee.majLe;
    if (locale !== null && (!majJournee || (majCommandes && majCommandes >= majJournee))) return locale;
    return etatJournee.etat?.reserve_commandes ?? locale ?? 0;
  },

  // Pour les écrans
  decisionVente(userId: number | undefined, quantite?: number): DecisionVente {
    return decisionVente(etatJournee.etat, venduSurLeTelephone(userId), quantite, dateDuJour(), journeeStore.reserveCommandes(userId));
  },
  versementPermis(): DecisionVente {
    return versementPermis(etatJournee.etat);
  },
  // Vendu et encaissé d'après le téléphone (toujours à jour, même hors ligne)
  venduDuJour(userId: number | undefined, date = dateDuJour()): number {
    return venduSurLeTelephone(userId, date);
  },
  encaisseDuJour(userId: number | undefined, date = dateDuJour()): { total: number; nonEnvoye: number } {
    return encaisseSurLeTelephone(userId, date);
  },
  dateFR,
};
