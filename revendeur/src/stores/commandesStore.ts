// Commandes livrées par les revendeurs (fonctionnalité 4) côté téléphone : commandes disponibles, « Mes commandes »
// (prises en charge), prendre / renoncer (Internet obligatoire). La dernière liste est gardée sur le téléphone, par
// revendeur, pour le hors ligne : « Mes commandes » reste visible (il pourra livrer sans réseau, fonctionnalité 5).
// Le serveur reste la dernière barrière (verrou : un seul revendeur prend une commande).
import { reactive } from 'vue';
import { mobileDataService } from '@/services/mobileDataService';
import { dataStore } from '@/stores/dataStore';
import type { CommandeRevendeur, CommandesResponse, EtatJournee, LocalClient, LocalVente } from '@/types/data';

// Livraison (fonctionnalité 5) : comment le client a payé
export type ModePaiementLivraison = 'tout' | 'partie' | 'rien';

// Date du jour du téléphone, AAAA-MM-JJ (heure locale)
const dateDuJour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const CLE_CACHE = 'bamti_commandes';

export const etatCommandes = reactive({
  userId: null as number | null,
  disponibles: [] as CommandeRevendeur[],
  mesCommandes: [] as CommandeRevendeur[],
  resteAVendre: null as number | null,
  reserve: 0,
  peutPrendre: false,
  majLe: null as string | null, // heure de la dernière liste reçue du serveur
  connu: false, // une liste a déjà été reçue (ou lue sur le téléphone)
  // Commandes livrées depuis ce téléphone : { id, date } (pour « N livrée(s) aujourd'hui »)
  livrees: [] as { id: number; date: string }[],
});

function ecrireCache(): void {
  try {
    localStorage.setItem(CLE_CACHE, JSON.stringify({
      userId: etatCommandes.userId,
      disponibles: etatCommandes.disponibles,
      mesCommandes: etatCommandes.mesCommandes,
      resteAVendre: etatCommandes.resteAVendre,
      reserve: etatCommandes.reserve,
      peutPrendre: etatCommandes.peutPrendre,
      majLe: etatCommandes.majLe,
      livrees: etatCommandes.livrees,
    }));
  } catch (_e) {
    // stockage indisponible : la liste reste en mémoire
  }
}

function vider(userId: number | null): void {
  etatCommandes.userId = userId;
  etatCommandes.disponibles = [];
  etatCommandes.mesCommandes = [];
  etatCommandes.resteAVendre = null;
  etatCommandes.reserve = 0;
  etatCommandes.peutPrendre = false;
  etatCommandes.majLe = null;
  etatCommandes.connu = false;
  etatCommandes.livrees = [];
}

function noter(r: CommandesResponse, userId: number | null): CommandesResponse {
  etatCommandes.userId = userId;
  // Une commande livrée sur ce téléphone mais pas encore reçue par le serveur ne revient pas dans la liste
  const livreesIci = new Set(etatCommandes.livrees.map((l) => l.id));
  etatCommandes.disponibles = (r.disponibles || []).filter((c) => !livreesIci.has(c.id));
  etatCommandes.mesCommandes = (r.mes_commandes || []).filter((c) => !livreesIci.has(c.id));
  etatCommandes.resteAVendre = r.reste_a_vendre;
  etatCommandes.reserve = r.reserve || 0;
  etatCommandes.peutPrendre = Boolean(r.peut_prendre);
  etatCommandes.majLe = new Date().toISOString();
  etatCommandes.connu = true;
  ecrireCache();
  return r;
}

export const commandesStore = {
  state: etatCommandes,

  // Lit la dernière liste gardée — seulement si elle appartient au revendeur connecté
  hydrate(userId: number | null): void {
    try {
      const brut = localStorage.getItem(CLE_CACHE);
      if (!brut) { vider(userId); return; }
      const c = JSON.parse(brut);
      if (c.userId !== userId) { vider(userId); return; }
      etatCommandes.userId = c.userId;
      etatCommandes.disponibles = c.disponibles || [];
      etatCommandes.mesCommandes = c.mesCommandes || [];
      etatCommandes.resteAVendre = c.resteAVendre ?? null;
      etatCommandes.reserve = c.reserve || 0;
      etatCommandes.peutPrendre = Boolean(c.peutPrendre);
      etatCommandes.majLe = c.majLe || null;
      etatCommandes.connu = true;
      etatCommandes.livrees = c.livrees || [];
    } catch (_e) {
      vider(userId);
    }
  },

  async rafraichir(token: string, userId: number | null): Promise<CommandesResponse> {
    return noter(await mobileDataService.commandes(token), userId);
  },

  async prendre(token: string, userId: number | null, id: number): Promise<CommandesResponse> {
    return noter(await mobileDataService.prendreCommande(token, id), userId);
  },

  async renoncer(token: string, userId: number | null, id: number): Promise<CommandesResponse> {
    return noter(await mobileDataService.renoncerCommande(token, id), userId);
  },

  // Sachets réservés par « Mes commandes » d'après le téléphone (null si aucune liste n'est connue)
  reserveLocale(userId: number | null | undefined): number | null {
    if (!etatCommandes.connu || etatCommandes.userId !== (userId ?? null)) return null;
    return etatCommandes.mesCommandes.reduce((s, c) => s + Number(c.quantite), 0);
  },

  // Livrer une commande (fonctionnalité 5), même sans réseau : vente du revendeur liée à la commande (type « livrer »,
  // client, quantité et prix de la commande ; « Pas payé » = échelonnée sans versement). Elle part avec les autres
  // ventes (le serveur impose les mêmes valeurs). La commande quitte tout de suite « Mes commandes ».
  async livrer(
    userId: number,
    commande: CommandeRevendeur,
    choix: { mode: ModePaiementLivraison; montant?: number; observation?: string },
    etat: EtatJournee | null,
    aujourdhui = dateDuJour(),
  ): Promise<LocalVente> {
    if (!etat || etat.date !== aujourdhui) throw new Error('État de la journée inconnu : ouvrez « Ma journée » avec Internet.');
    if (etat.journee.statut !== 'ouverte') throw new Error('Journée clôturée : plus aucune livraison aujourd’hui.');
    // Au moins un chargement fait aujourd'hui (plusieurs chargements par jour, 2026-12-12)
    if (!(etat.charge > 0 || etat.chargement?.statut === 'chargee')) throw new Error('Vous n’êtes pas chargé aujourd’hui : livraison impossible.');
    if (!etatCommandes.mesCommandes.some((c) => c.id === commande.id)) throw new Error('Cette commande n’est plus dans « Mes commandes ».');
    const total = commande.quantite * commande.prix_unitaire;
    let montant = 0;
    if (choix.mode === 'tout') montant = total;
    if (choix.mode === 'partie') {
      montant = Number(choix.montant);
      if (!(montant > 0) || montant >= total) {
        throw new Error(`Tapez le montant reçu : plus de 0 et moins que ${new Intl.NumberFormat('fr-FR').format(total)} F (sinon choisissez « Payé tout »).`);
      }
    }
    const client: LocalClient = dataStore.state.clients.find((c) => c.id === commande.id_client)
      || { id: commande.id_client, uuid: null, nom: commande.client || 'Client', prenom: '', telephone: commande.telephone, adresse: commande.adresse };
    const vente = await dataStore.addVenteOffline({
      userId,
      client,
      type_vente: 'livrer',
      quantite: commande.quantite,
      prix_unitaire: commande.prix_unitaire,
      type_paiement: choix.mode === 'tout' ? 'total' : 'echellonner',
      date_vente: aujourdhui,
      montant_verse: montant,
      observation: String(choix.observation || '').trim() || `Livraison de la commande n° ${commande.id}`,
      id_commande: commande.id,
    });
    etatCommandes.mesCommandes = etatCommandes.mesCommandes.filter((c) => c.id !== commande.id);
    etatCommandes.livrees = [...etatCommandes.livrees.filter((l) => l.date === aujourdhui), { id: commande.id, date: aujourdhui }];
    etatCommandes.reserve = etatCommandes.mesCommandes.reduce((s, c) => s + Number(c.quantite), 0);
    etatCommandes.majLe = new Date().toISOString(); // information la plus récente : la réservation est devenue une vente
    ecrireCache();
    return vente;
  },

  livreesAujourdhui(aujourdhui = dateDuJour()): number {
    return etatCommandes.livrees.filter((l) => l.date === aujourdhui).length;
  },

  nombreMesCommandes(userId: number | null | undefined): number {
    return etatCommandes.userId === (userId ?? null) ? etatCommandes.mesCommandes.length : 0;
  },
};
