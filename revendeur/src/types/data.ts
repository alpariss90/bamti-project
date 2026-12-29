// Identifiant unique (uuid) donné à la saisie sur le téléphone : il suit le client, la vente ou le
// paiement jusqu'au serveur et sert à reconnaître un élément déjà envoyé (pas de doublon).
// Vide pour un client saisi au guichet (il est alors désigné par son id serveur).

// État d'une vente ou d'un paiement : encore sur le téléphone, reçu par le serveur, validé par l'admin
// refusee : refusée par le serveur, en attente de la décision du gestionnaire (correction G1)
export type StatutEnvoi = 'telephone' | 'envoyee' | 'validee' | 'refusee';

export interface LocalClient {
  id: number;
  uuid?: string | null;
  nom: string;
  prenom: string;
  telephone: string | null;
  adresse: string | null;
}

export interface LocalVente {
  id: number;
  uuid?: string | null;
  client_uuid?: string | null;
  statut?: StatutEnvoi;
  type_vente: 'livrer' | 'usine';
  quantite: number;
  observation: string | null;
  type_paiement: 'total' | 'echellonner';
  montant: number;
  prix_unitaire: number;
  date_vente: string;
  id_client: number;
  user: number;
  // Livraison d'une commande prise en charge (commandes livrées par les revendeurs)
  id_commande?: number | null;
  // Refusée par le serveur (statut « refusee ») : motif affiché (correction G1)
  motif_refus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocalPaiement {
  id: number;
  uuid?: string | null;
  vente_uuid?: string | null;
  statut?: StatutEnvoi;
  montant: number;
  date: string;
  id_vente: number;
  observation: string | null;
  createdAt: string;
  updatedAt: string;
  motif_refus?: string | null; // refusé par le serveur (correction G1)
}

export interface BootstrapData {
  clients: LocalClient[];
  ventes: LocalVente[];
  paiements: LocalPaiement[];
}

export interface BootstrapResponse {
  success: boolean;
  data: BootstrapData;
}

export interface PendingClientPayload {
  id_local: number;
  uuid?: string;
  nom: string;
  prenom: string;
  telephone: string | null;
  adresse: string | null;
}

export interface PendingVentePayload {
  id_local: number;
  uuid?: string;
  client_uuid?: string | null;
  id_client_local: number;
  id_client?: number;
  type_vente: 'livrer' | 'usine';
  quantite: number;
  prix_unitaire: number;
  type_paiement: 'total' | 'echellonner';
  date_vente: string;
  observation: string | null;
  id_commande?: number | null;
}

export interface PendingPaiementPayload {
  id_local: number;
  uuid?: string;
  vente_uuid?: string | null;
  id_vente_local: number;
  id_vente?: number;
  montant: number;
  date: string;
  observation: string | null;
}

// Format envoyé à POST /api/mobile/sync : tout est désigné par son uuid
export interface SyncClient {
  uuid: string;
  nom: string;
  prenom: string;
  telephone: string | null;
  adresse: string | null;
}

export interface SyncVente {
  uuid: string;
  client_uuid?: string; // client saisi sur un téléphone
  id_client?: number;   // client officiel (saisi au guichet)
  type_vente: 'livrer' | 'usine';
  quantite: number;
  prix_unitaire: number;
  type_paiement: 'total' | 'echellonner';
  date_vente: string;
  observation: string | null;
  id_commande?: number; // livraison d'une commande : le serveur impose client, quantité et prix
}

export interface SyncPaiement {
  uuid: string;
  vente_uuid: string;
  montant: number;
  date: string;
  observation: string | null;
}

export interface SyncPayload {
  clients: SyncClient[];
  ventes: SyncVente[];
  paiements: SyncPaiement[];
}

export interface SyncResponse {
  success: boolean;
  message: string;
  resultats: {
    clients: number;
    ventes: number;
    paiements: number;
    deja_recus: number;
    acceptes: { clients: string[]; ventes: string[]; paiements: string[] };
    erreurs: string[];
    // Correction G1 : état de chaque vente / versement refusé (absent sur un ancien serveur)
    refuses?: RefusEnvoi[];
  };
  // Liste à jour des clients redevables, numéros seulement (absente sur un ancien serveur)
  clients_redevables?: number[];
}

export interface RefusEnvoi {
  uuid: string;
  type: 'vente' | 'versement';
  statut: 'en_attente' | 'acceptee' | 'rejetee';
  motif: string;
  motif_decision: string | null;
}

export interface RecetteVente {
  id: number;
  type_vente: 'livrer' | 'usine';
  quantite: number;
  observation: string | null;
  type_paiement: 'total' | 'echellonner';
  montant: number;
  prix_unitaire: number;
  date_vente: string;
  id_client: number;
  Client: { id: number; nom: string; prenom: string } | null;
  montantTotal: number;
  montantPayes: number;
  reste: number;
}

export interface RecetteTotaux {
  totalVente: number;
  totalEncaisse: number;
  totalReste: number;
  totalQte: number;
  gainRevendeur: number;
}

export interface RecetteResponse {
  success: boolean;
  ventes: RecetteVente[];
  totaux: RecetteTotaux;
}

// ── Journée du revendeur (Étape 1 bis) : réponse de GET /api/mobile/journee ──
export type StatutJournee = 'ouverte' | 'cloturee' | 'controlee';
export type StatutChargement = 'demandee' | 'validee' | 'chargee' | 'annulee';
export type StatutRemise = 'en_attente' | 'recue' | 'refusee' | 'annulee';

export interface EtatJournee {
  date: string;
  journee: { statut: StatutJournee; cloture_par: 'revendeur' | 'gestionnaire' | null; date_cloture: string | null };
  chargement: {
    statut: StatutChargement;
    quantite_demandee: number;
    quantite: number | null;
    bonus: number;
    motif_annulation: string | null;
  } | null;
  bon: { code: string; code_affiche: string; qr_svg: string } | null;
  charge: number;
  vendu: number;
  reste_a_vendre: number;
  // Sachets réservés par les commandes prises en charge (déjà déduits de reste_a_vendre) — commandes des revendeurs
  reserve_commandes?: number;
  // Plusieurs chargements par jour (2026-12-12) : chargements faits, bonus de tous les chargements faits,
  // nouvelle demande permise d'après le serveur (ventes déjà envoyées seulement). Absents d'un ancien serveur.
  nb_charges?: number;
  bonus_total?: number;
  nouvelle_demande?: { permise: boolean; motif: string | null };
  ventes_ouvertes: boolean;
  encaisse: number;
  journee_a_cloturer: { date: string } | null;
  remise: {
    statut: StatutRemise;
    destinataire: { id: number; nom: string } | null;
    montant_attendu: number;
    montant_remis: number;
    commentaire_ecart: string | null;
    motif_refus: string | null;
  } | null;
  argent_chez_moi: boolean;
  destinataires: { id: number; nom: string; profil: string }[];
  // Numéros des clients qui doivent encore de l'argent (crédit bloqué pour les redevables ; absent sur un ancien serveur)
  clients_redevables?: number[];
}

// ── Commandes livrées par les revendeurs : réponse de GET /api/mobile/commandes (et prendre / renoncer) ──
export interface CommandeRevendeur {
  id: number;
  id_client: number;
  client: string | null;
  telephone: string | null;
  adresse: string | null;
  quantite: number;
  prix_unitaire: number;
  montant: number;
  date_commande: string;
  en_retard: boolean;
  prise_par: number | null;
  prise_par_nom: string | null;
  date_prise: string | null;
}

export interface CommandesResponse {
  success: boolean;
  message?: string;
  disponibles: CommandeRevendeur[];
  mes_commandes: CommandeRevendeur[];
  reste_a_vendre: number;
  reserve: number;
  peut_prendre: boolean;
}

export interface EtatJourneeResponse {
  success: boolean;
  data: EtatJournee;
  message?: string;
}
