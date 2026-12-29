import { reactive, toRaw } from 'vue';
import { mobileDataService } from '@/services/mobileDataService';
import { localDataStorage } from '@/services/localDataStorage';
import { genererUuid } from '@/services/uuid';
import { alertesStore } from '@/stores/alertesStore';
import { authStore } from '@/stores/auth';
import { localAuthStorage } from '@/services/localAuthStorage';
import { enregistrerRedevables } from '@/services/redevables';
import type {
  RefusEnvoi,
  LocalClient,
  LocalPaiement,
  LocalVente,
  PendingClientPayload,
  PendingPaiementPayload,
  PendingVentePayload,
  SyncPayload,
} from '@/types/data';

interface DataState {
  clients: LocalClient[];
  ventes: LocalVente[];
  paiements: LocalPaiement[];
  pendingClients: PendingClientPayload[];
  pendingVentes: PendingVentePayload[];
  pendingPaiements: PendingPaiementPayload[];
}

const state = reactive<DataState>({
  clients: [],
  ventes: [],
  paiements: [],
  pendingClients: [],
  pendingVentes: [],
  pendingPaiements: [],
});

function nextLocalId(): number {
  return -Math.floor(Date.now() + Math.random() * 1000);
}

function totalPaidForVente(venteId: number): number {
  return state.paiements
    .filter((paiement) => paiement.id_vente === venteId)
    .reduce((sum, paiement) => sum + Number(paiement.montant), 0);
}

async function loadFromLocal(): Promise<void> {
  state.clients = await localDataStorage.getClients();
  state.ventes = await localDataStorage.getVentes();
  state.paiements = await localDataStorage.getPaiements();
  state.pendingClients = await localDataStorage.getPendingClients();
  state.pendingVentes = await localDataStorage.getPendingVentes();
  state.pendingPaiements = await localDataStorage.getPendingPaiements();

  if (migrerVersUuid()) {
    await persistBusinessData();
    await persistPendingData();
  }
}

// Données saisies avec une ancienne version de l'application (sans uuid) :
// on donne un uuid à tout ce qui attend encore d'être envoyé. Les copies déjà envoyées
// seront remplacées par celles du serveur au prochain restoreFromServer.
// Retourne true si quelque chose a changé.
function migrerVersUuid(): boolean {
  let modifie = false;

  for (const pending of state.pendingClients) {
    const local = state.clients.find((client) => client.id === pending.id_local);
    const uuid = pending.uuid || local?.uuid || genererUuid();
    if (pending.uuid !== uuid) { pending.uuid = uuid; modifie = true; }
    if (local && local.uuid !== uuid) { local.uuid = uuid; modifie = true; }
  }

  for (const pending of state.pendingVentes) {
    const local = state.ventes.find((vente) => vente.id === pending.id_local);
    const uuid = pending.uuid || local?.uuid || genererUuid();
    if (pending.uuid !== uuid) { pending.uuid = uuid; modifie = true; }
    if (local && local.uuid !== uuid) { local.uuid = uuid; modifie = true; }
    if (local && !local.statut) { local.statut = 'telephone'; modifie = true; }

    if (pending.client_uuid === undefined) {
      const client = state.clients.find((item) => item.id === pending.id_client_local);
      pending.client_uuid = client?.uuid || null;
      if (local) local.client_uuid = pending.client_uuid;
      modifie = true;
    }
  }

  // Versements à 0 F créés par l'ancienne version : rien à envoyer
  const avant = state.pendingPaiements.length;
  state.pendingPaiements = state.pendingPaiements.filter((pending) => Number(pending.montant) > 0);
  if (state.pendingPaiements.length !== avant) modifie = true;

  for (const pending of state.pendingPaiements) {
    const local = state.paiements.find((paiement) => paiement.id === pending.id_local);
    const uuid = pending.uuid || local?.uuid || genererUuid();
    if (pending.uuid !== uuid) { pending.uuid = uuid; modifie = true; }
    if (local && local.uuid !== uuid) { local.uuid = uuid; modifie = true; }
    if (local && !local.statut) { local.statut = 'telephone'; modifie = true; }

    if (!pending.vente_uuid) {
      const vente = state.ventes.find((item) => item.id === pending.id_vente_local);
      if (vente?.uuid) {
        pending.vente_uuid = vente.uuid;
        if (local) local.vente_uuid = vente.uuid;
        modifie = true;
      }
    }
  }

  return modifie;
}

async function persistBusinessData(): Promise<void> {
  await localDataStorage.saveClients(state.clients.map(toRaw));
  await localDataStorage.saveVentes(state.ventes.map(toRaw));
  await localDataStorage.savePaiements(state.paiements.map(toRaw));
}

async function persistPendingData(): Promise<void> {
  await localDataStorage.savePendingClients(state.pendingClients.map(toRaw));
  await localDataStorage.savePendingVentes(state.pendingVentes.map(toRaw));
  await localDataStorage.savePendingPaiements(state.pendingPaiements.map(toRaw));
}

// Recharge depuis le serveur : les éléments déjà envoyés sont remplacés par la copie du serveur
// (un seul exemplaire, avec son état « envoyée » ou « validée ») ; seuls les éléments encore
// en attente d'envoi restent tels quels sur le téléphone. La correspondance se fait par uuid.
async function rechargerDepuisServeur(token: string): Promise<{ clients: number; ventes: number; paiements: number }> {
  const response = await mobileDataService.restore(token);
  // Toujours repartir du stockage local (ex. : à la connexion, la mémoire est encore vide) :
  // sinon la file d'attente serait écrasée et les ventes non envoyées perdues.
  await loadFromLocal();
  const serveur = response.data;

  // Ce que le téléphone connaissait déjà (pour compter les nouveautés)
  const clesConnues = new Set([
    ...state.clients.map((c) => c.uuid || `client:${c.id}`),
    ...state.ventes.map((v) => v.uuid || ''),
    ...state.paiements.map((p) => p.uuid || ''),
  ]);

  // Éléments en attente que le serveur a déjà (réponse perdue lors d'un envoi précédent) : retirés de la file
  const uuidsServeur = new Set(
    [...serveur.clients, ...serveur.ventes, ...serveur.paiements].map((e) => e.uuid).filter(Boolean)
  );
  state.pendingClients = state.pendingClients.filter((p) => !p.uuid || !uuidsServeur.has(p.uuid));
  state.pendingVentes = state.pendingVentes.filter((p) => !p.uuid || !uuidsServeur.has(p.uuid));
  state.pendingPaiements = state.pendingPaiements.filter((p) => !p.uuid || !uuidsServeur.has(p.uuid));

  const enAttente = new Set(
    [...state.pendingClients, ...state.pendingVentes, ...state.pendingPaiements].map((p) => p.uuid)
  );

  const clientsLocaux = state.clients.filter((c) => c.uuid && enAttente.has(c.uuid));
  const ventesLocales = state.ventes.filter((v) => v.uuid && enAttente.has(v.uuid));
  const paiementsLocaux = state.paiements.filter((p) => p.uuid && enAttente.has(p.uuid));

  const clients = [...clientsLocaux, ...serveur.clients];
  const ventes = [...ventesLocales, ...serveur.ventes];

  // Les éléments locaux pointent vers leur client / leur vente par uuid : on remet le bon id
  for (const vente of ventesLocales) {
    const client = vente.client_uuid ? clients.find((c) => c.uuid === vente.client_uuid) : null;
    if (client) vente.id_client = client.id;
  }
  for (const paiement of paiementsLocaux) {
    const vente = paiement.vente_uuid ? ventes.find((v) => v.uuid === paiement.vente_uuid) : null;
    if (vente) paiement.id_vente = vente.id;
  }

  state.clients = clients;
  state.ventes = ventes;
  state.paiements = [...paiementsLocaux, ...serveur.paiements];

  await persistBusinessData();
  await persistPendingData();

  return {
    clients: serveur.clients.filter((c) => !clesConnues.has(c.uuid || `client:${c.id}`)).length,
    ventes: serveur.ventes.filter((v) => !clesConnues.has(v.uuid || '')).length,
    paiements: serveur.paiements.filter((p) => !clesConnues.has(p.uuid || '')).length,
  };
}

// Résultat d'un envoi. refusees : éléments refusés qui attendent la décision du gestionnaire (correction G1) ;
// rejetes : textes des éléments rejetés par le gestionnaire (retirés du téléphone, une alerte est ajoutée).
export interface ResultatEnvoi {
  synced: number;
  errors: string[];
  refusees?: number;
  rejetes?: string[];
}

const fmtF = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n)} F`;
const dateFR = (d: string) => String(d || '').slice(0, 10).split('-').reverse().join('/');

// Correction G1 : applique l'état des éléments refusés renvoyé par le serveur.
//   en_attente → l'élément reste dans la file, marqué « Refusée » avec le motif ;
//   rejetee → l'élément (et les versements d'une vente rejetée) sort du téléphone, avec une alerte.
function appliquerRefus(refuses: RefusEnvoi[]): { refusees: number; rejetes: string[] } {
  const rejetes: string[] = [];
  for (const r of refuses) {
    if (r.statut === 'en_attente') {
      const element = r.type === 'vente' ? state.ventes.find((v) => v.uuid === r.uuid) : state.paiements.find((p) => p.uuid === r.uuid);
      if (element) { element.statut = 'refusee'; element.motif_refus = r.motif; }
    } else if (r.statut === 'rejetee') {
      const motif = r.motif_decision ? ` : ${r.motif_decision}` : '';
      if (r.type === 'vente') {
        const vente = state.ventes.find((v) => v.uuid === r.uuid);
        const encaisse = vente ? state.paiements.filter((p) => p.id_vente === vente.id).reduce((t, p) => t + Number(p.montant), 0) : 0;
        const texte = vente
          ? `Vente du ${dateFR(vente.date_vente)} (${vente.quantite} sachets) rejetée par le gestionnaire${motif}.`
            + (encaisse > 0 ? ` ${fmtF(encaisse)} ne comptent plus dans votre argent : remettez-les au gestionnaire, qui enregistrera la vente.` : '')
          : `Une vente a été rejetée par le gestionnaire${motif}.`;
        if (vente) {
          const idsPaiements = new Set(state.paiements.filter((p) => p.id_vente === vente.id).map((p) => p.uuid));
          state.paiements = state.paiements.filter((p) => p.id_vente !== vente.id);
          state.pendingPaiements = state.pendingPaiements.filter((p) => p.vente_uuid !== r.uuid && !idsPaiements.has(p.uuid));
          state.ventes = state.ventes.filter((v) => v.uuid !== r.uuid);
        }
        state.pendingVentes = state.pendingVentes.filter((p) => p.uuid !== r.uuid);
        alertesStore.ajouter(r.uuid, texte);
        rejetes.push(texte);
      } else {
        const paiement = state.paiements.find((p) => p.uuid === r.uuid);
        const texte = paiement
          ? `Versement de ${fmtF(Number(paiement.montant))} du ${dateFR(paiement.date)} rejeté par le gestionnaire${motif}. Ce montant ne compte plus dans votre argent : remettez-le au gestionnaire.`
          : `Un versement a été rejeté par le gestionnaire${motif}.`;
        state.paiements = state.paiements.filter((p) => p.uuid !== r.uuid);
        state.pendingPaiements = state.pendingPaiements.filter((p) => p.uuid !== r.uuid);
        // Versement d'une vente rejetée dans le même envoi : déjà retiré avec elle, l'alerte de la vente suffit
        if (paiement) {
          alertesStore.ajouter(r.uuid, texte);
          rejetes.push(texte);
        }
      }
    }
  }
  const refusees = state.ventes.filter((v) => v.statut === 'refusee').length + state.paiements.filter((p) => p.statut === 'refusee').length;
  return { refusees, rejetes };
}

// Tablette partagée (2026-12-12) : revendeur d'une vente en attente (par son uuid) ; undefined si inconnue
function revendeurDeVente(uuid: string | null | undefined): number | undefined {
  return uuid ? state.ventes.find((v) => v.uuid === uuid)?.user : undefined;
}

// Élément du revendeur connecté ? (personne de connecté, ou vente inconnue : oui, comme avant)
function aMoi(venteUuid: string | null | undefined): boolean {
  const moi = authStore.state.user?.id;
  const id = revendeurDeVente(venteUuid);
  return moi === undefined || id === undefined || id === moi;
}

// Refusé par le serveur, en attente de la décision du gestionnaire (correction G1) : déjà reçu par le serveur
const estRefuse = (uuid: string | null | undefined, liste: { uuid?: string | null; statut?: string }[]) =>
  !!uuid && liste.some((e) => e.uuid === uuid && e.statut === 'refusee');

// Ventes et versements en attente du revendeur connecté ; sansRefuses : seulement ceux jamais reçus par le serveur
function mesEnAttente(sansRefuses = false): number {
  const ventes = state.pendingVentes.filter((p) => aMoi(p.uuid) && !(sansRefuses && estRefuse(p.uuid, state.ventes)));
  const paiements = state.pendingPaiements.filter((p) => aMoi(p.vente_uuid) && !(sansRefuses && estRefuse(p.uuid, state.paiements)));
  return ventes.length + paiements.length;
}

// Revendeurs à qui appartiennent les ventes et versements jamais reçus par le serveur (les refus en attente du
// gestionnaire, déjà reçus, ne comptent pas : ils restent sur la tablette sans être envoyés par un autre revendeur)
function proprietairesEnvois(): number[] {
  const ids = [
    ...state.pendingVentes.filter((p) => !estRefuse(p.uuid, state.ventes)).map((p) => revendeurDeVente(p.uuid)),
    ...state.pendingPaiements.filter((p) => !estRefuse(p.uuid, state.paiements)).map((p) => revendeurDeVente(p.vente_uuid)),
  ].filter((id): id is number => typeof id === 'number');
  return [...new Set(ids)];
}

// Envoi de la file d'attente (appelé par dataStore.syncPendingData, un envoi à la fois)
async function envoyerFile(
  token: string,
  options: { exclureClientsSansVente?: boolean }
): Promise<ResultatEnvoi> {
  if (!state.pendingClients.length && !state.pendingVentes.length && !state.pendingPaiements.length) {
    return { synced: 0, errors: [] };
  }

  const pendingClientIds = new Set(state.pendingClients.map((client) => client.id_local));
  const clientIdsWithVentes = new Set(
    state.pendingVentes
      .map((vente) => vente.id_client_local)
      .filter((id) => pendingClientIds.has(id))
  );
  // Tablette partagée (2026-12-12) : le serveur range tout ce qu'il reçoit au nom du revendeur connecté ; on n'envoie
  // donc que les ventes et versements du revendeur connecté (ceux d'un autre restent jusqu'à sa connexion).
  const ventesAEnvoyer = state.pendingVentes.filter((vente) => aMoi(vente.uuid));
  const clientsDeMesVentes = new Set(ventesAEnvoyer.map((vente) => vente.id_client_local));
  const orphanClients = state.pendingClients.filter((client) => !clientIdsWithVentes.has(client.id_local));
  // Envoi automatique : un client tout juste créé (sa vente va suivre) est laissé de côté, le reste part.
  // Bouton « Synchroniser » : on bloque et on explique, comme avant.
  if (orphanClients.length && !options.exclureClientsSansVente) {
    const names = orphanClients.map((client) => `${client.nom} ${client.prenom}`.trim()).join(', ');
    throw new Error(
      `Synchronisation bloquee: chaque client hors ligne doit avoir au moins une vente. Client(s) concerne(s): ${names}.`
    );
  }
  const clientsAEnvoyer = state.pendingClients.filter((client) => clientsDeMesVentes.has(client.id_local));

  // Versement saisi avec l'ancienne version sur une vente inconnue : impossible à rattacher
  const paiementsSansVente = state.pendingPaiements.filter((paiement) => !paiement.vente_uuid);

  const payload: SyncPayload = {
    clients: clientsAEnvoyer.map((client) => ({
      uuid: client.uuid as string,
      nom: client.nom,
      prenom: client.prenom,
      telephone: client.telephone,
      adresse: client.adresse,
    })),
    ventes: ventesAEnvoyer.map((vente) => ({
      uuid: vente.uuid as string,
      ...(vente.client_uuid ? { client_uuid: vente.client_uuid } : { id_client: vente.id_client }),
      type_vente: vente.type_vente,
      quantite: vente.quantite,
      prix_unitaire: vente.prix_unitaire,
      type_paiement: vente.type_paiement,
      date_vente: vente.date_vente,
      observation: vente.observation,
      ...(vente.id_commande ? { id_commande: vente.id_commande } : {}),
    })),
    paiements: state.pendingPaiements
      .filter((paiement) => paiement.vente_uuid && aMoi(paiement.vente_uuid))
      .map((paiement) => ({
        uuid: paiement.uuid as string,
        vente_uuid: paiement.vente_uuid as string,
        montant: paiement.montant,
        date: paiement.date,
        observation: paiement.observation,
      })),
  };

  // Rien d'envoyable (ex. seulement un client sans vente, laissé de côté)
  if (!payload.clients.length && !payload.ventes.length && !payload.paiements.length) {
    return { synced: 0, errors: [] };
  }

  const response = await mobileDataService.sync(token, payload);
  // Crédit bloqué pour les redevables : liste à jour des clients qui doivent encore de l'argent
  enregistrerRedevables(response.clients_redevables);
  const { acceptes } = response.resultats;
  const uuidsAcceptes = new Set([...acceptes.clients, ...acceptes.ventes, ...acceptes.paiements]);

  state.pendingClients = state.pendingClients.filter((p) => !p.uuid || !uuidsAcceptes.has(p.uuid));
  state.pendingVentes = state.pendingVentes.filter((p) => !p.uuid || !uuidsAcceptes.has(p.uuid));
  state.pendingPaiements = state.pendingPaiements.filter((p) => !p.uuid || !uuidsAcceptes.has(p.uuid));
  for (const vente of state.ventes) {
    if (vente.uuid && uuidsAcceptes.has(vente.uuid) && (vente.statut === 'telephone' || vente.statut === 'refusee')) {
      vente.statut = 'envoyee';
      vente.motif_refus = null;
    }
  }
  for (const paiement of state.paiements) {
    if (paiement.uuid && uuidsAcceptes.has(paiement.uuid) && (paiement.statut === 'telephone' || paiement.statut === 'refusee')) {
      paiement.statut = 'envoyee';
      paiement.motif_refus = null;
    }
  }
  // Correction G1 : refusés en attente (marqués) et rejetés par le gestionnaire (retirés, avec une alerte)
  const avecRefus = Array.isArray(response.resultats.refuses);
  const { refusees, rejetes } = appliquerRefus(response.resultats.refuses || []);
  await persistBusinessData();
  await persistPendingData();

  // Remplace les copies envoyées par celles du serveur (un seul exemplaire de chaque vente)
  try {
    await rechargerDepuisServeur(token);
  } catch (_error) {
    // Les données locales restent correctes ; la prochaine mise à jour s'en chargera.
  }

  // Avec un serveur récent, ventes et versements refusés sont suivis à part (refusees, rejetes) : seules les autres
  // erreurs restent (ex. client sans nom)
  const erreursServeur = (response.resultats.erreurs || [])
    .filter((e) => !avecRefus || !(e.startsWith('Vente du ') || e.startsWith('Versement de ')));
  const errors = [
    ...erreursServeur,
    ...paiementsSansVente.map(
      (paiement) => `Versement de ${paiement.montant} F du ${paiement.date} : vente introuvable, a ressaisir.`
    ),
  ];

  return { synced: uuidsAcceptes.size, errors, refusees, rejetes };
}

// Un seul envoi à la fois (bouton « Synchroniser » et envoi automatique) : le suivant attend la fin du précédent
let fileEnvoi: Promise<unknown> = Promise.resolve();

export const dataStore = {
  state,

  async hydrate(): Promise<void> {
    await loadFromLocal();
  },

  async restoreFromServer(token: string): Promise<{ clients: number; ventes: number; paiements: number }> {
    return rechargerDepuisServeur(token);
  },

  // Chargement à l'ouverture de l'accueil : même fusion par uuid que restoreFromServer
  async syncInitialData(token: string): Promise<void> {
    await rechargerDepuisServeur(token);
  },

  async addClientOffline(payload: {
    nom: string;
    prenom: string;
    telephone?: string;
    adresse?: string;
  }): Promise<LocalClient> {
    const client: LocalClient = {
      id: nextLocalId(),
      uuid: genererUuid(),
      nom: payload.nom.trim(),
      prenom: payload.prenom.trim(),
      telephone: payload.telephone?.trim() || null,
      adresse: payload.adresse?.trim() || null,
    };

    state.clients = [client, ...state.clients];
    state.pendingClients = [
      ...state.pendingClients,
      {
        id_local: client.id,
        uuid: client.uuid as string,
        nom: client.nom,
        prenom: client.prenom,
        telephone: client.telephone,
        adresse: client.adresse,
      },
    ];
    await persistBusinessData();
    await persistPendingData();
    return client;
  },

  async addVenteOffline(payload: {
    userId: number;
    client: LocalClient;
    type_vente: 'livrer' | 'usine';
    quantite: number;
    prix_unitaire: number;
    type_paiement: 'total' | 'echellonner';
    date_vente: string;
    montant_verse?: number;
    observation?: string;
    id_commande?: number | null; // livraison d'une commande (montant versé 0 accepté : « Pas payé »)
  }): Promise<LocalVente> {
    // Le serveur refuse une quantité à virgule : on l'arrête dès la saisie (correction B3)
    if (!Number.isInteger(Number(payload.quantite)) || Number(payload.quantite) <= 0) {
      throw new Error('La quantité doit être un nombre entier de sachets (pas de virgule).');
    }
    const now = new Date().toISOString();
    const venteId = nextLocalId();
    const total = Number(payload.quantite) * Number(payload.prix_unitaire);
    const montantVerse =
      payload.type_paiement === 'total'
        ? total
        : Math.max(0, Number(payload.montant_verse || 0));

    if (payload.type_paiement === 'echellonner' && montantVerse > total) {
      throw new Error('Le montant verse ne peut pas depasser le montant total de la vente.');
    }

    // Client saisi sur un téléphone : désigné par son uuid ; client du guichet : par son id
    const clientUuid = payload.client.uuid || null;

    const vente: LocalVente = {
      id: venteId,
      uuid: genererUuid(),
      client_uuid: clientUuid,
      statut: 'telephone',
      type_vente: payload.type_vente,
      quantite: Number(payload.quantite),
      observation: payload.observation?.trim() || null,
      type_paiement: payload.type_paiement,
      montant: total,
      prix_unitaire: Number(payload.prix_unitaire),
      date_vente: payload.date_vente,
      id_client: payload.client.id,
      user: payload.userId,
      id_commande: payload.id_commande ?? null,
      createdAt: now,
      updatedAt: now,
    };

    state.ventes = [vente, ...state.ventes];
    state.pendingVentes = [
      ...state.pendingVentes,
      {
        id_local: vente.id,
        uuid: vente.uuid as string,
        id_client_local: payload.client.id,
        id_client: payload.client.id > 0 ? payload.client.id : undefined,
        client_uuid: clientUuid,
        type_vente: payload.type_vente,
        quantite: vente.quantite,
        prix_unitaire: vente.prix_unitaire,
        type_paiement: vente.type_paiement,
        date_vente: vente.date_vente,
        observation: vente.observation,
        id_commande: vente.id_commande ?? null,
      },
    ];

    // Versement à la vente (aucun versement à 0 F)
    if (montantVerse > 0) {
      const paiement: LocalPaiement = {
        id: nextLocalId(),
        uuid: genererUuid(),
        vente_uuid: vente.uuid,
        statut: 'telephone',
        montant: montantVerse,
        date: payload.date_vente,
        id_vente: venteId,
        observation: null,
        createdAt: now,
        updatedAt: now,
      };

      state.paiements = [paiement, ...state.paiements];
      state.pendingPaiements = [
        ...state.pendingPaiements,
        {
          id_local: paiement.id,
          uuid: paiement.uuid as string,
          id_vente_local: vente.id,
          vente_uuid: vente.uuid,
          montant: paiement.montant,
          date: paiement.date,
          observation: paiement.observation,
        },
      ];
    }

    await persistBusinessData();
    await persistPendingData();
    return vente;
  },

  async addPaiementOffline(payload: {
    venteId: number;
    montant: number;
    date: string;
    observation?: string;
  }): Promise<void> {
    const vente = state.ventes.find((item) => item.id === payload.venteId);
    if (!vente) {
      throw new Error('Vente introuvable.');
    }
    if (!vente.uuid) {
      throw new Error('Cette vente date d\'avant la mise a jour de l\'application : faites « Mise a jour » (avec internet) puis reessayez.');
    }

    const montant = Number(payload.montant);
    if (montant <= 0) {
      throw new Error('Le montant doit etre superieur a 0.');
    }

    const dejaPaye = totalPaidForVente(vente.id);
    const reste = Math.max(0, Number(vente.montant) - dejaPaye);
    if (montant > reste) {
      throw new Error(`Montant depasse. Reste a payer: ${reste}.`);
    }

    const now = new Date().toISOString();
    const paiement: LocalPaiement = {
      id: nextLocalId(),
      uuid: genererUuid(),
      vente_uuid: vente.uuid,
      statut: 'telephone',
      montant,
      date: payload.date,
      id_vente: vente.id,
      observation: payload.observation?.trim() || null,
      createdAt: now,
      updatedAt: now,
    };

    state.paiements = [paiement, ...state.paiements];
    state.pendingPaiements = [
      ...state.pendingPaiements,
      {
        id_local: paiement.id,
        uuid: paiement.uuid as string,
        id_vente_local: vente.id,
        id_vente: vente.id > 0 ? vente.id : undefined,
        vente_uuid: vente.uuid,
        montant: paiement.montant,
        date: paiement.date,
        observation: paiement.observation,
      },
    ];

    await persistBusinessData();
    await persistPendingData();
  },

  // Envoie la file d'attente au serveur. Chaque élément porte son uuid : un renvoi ne crée pas de doublon.
  // Les éléments acceptés sortent de la file ; les refusés y restent avec le motif dans errors.
  // exclureClientsSansVente (envoi automatique) : un client sans vente reste sur le téléphone au lieu de tout bloquer.
  syncPendingData(
    token: string,
    options: { exclureClientsSansVente?: boolean } = {}
  ): Promise<ResultatEnvoi> {
    const envoi = fileEnvoi.then(() => envoyerFile(token, options));
    fileEnvoi = envoi.catch(() => undefined);
    return envoi;
  },

  // Ventes et versements refusés par le serveur qui attendent la décision du gestionnaire (correction G1)
  // Refus en attente du gestionnaire, du revendeur connecté seulement (tablette partagée)
  getRefuseesCount(): number {
    return state.ventes.filter((v) => v.statut === 'refusee' && aMoi(v.uuid)).length
      + state.paiements.filter((p) => p.statut === 'refusee' && aMoi(p.vente_uuid)).length;
  },

  // Ventes et versements du revendeur connecté encore sur la tablette ; sansRefuses : sans les refus déjà reçus
  mesEnAttente,

  proprietairesEnvois,

  // Avant « Se déconnecter » : message si des ventes ou versements ne sont pas encore envoyés, sinon null
  avertissementDeconnexion(): string | null {
    const n = mesEnAttente(true);
    if (!n) return null;
    return `${n} vente(s) ou versement(s) ne sont pas encore envoyés. Tant qu'ils ne sont pas partis, aucun autre `
      + 'revendeur ne pourra se connecter sur cette tablette. Reconnectez-vous avec Internet pour les envoyer.\n\n'
      + 'Se déconnecter quand même ?';
  },

  // Tablette partagée (2026-12-12) : un autre revendeur ne peut pas se connecter tant que des ventes ou versements
  // d'un premier revendeur ne sont pas envoyés (sinon le serveur les rangerait à son nom). Message, ou null.
  async refusConnexion(userId: number): Promise<string | null> {
    await loadFromLocal();
    const autres = proprietairesEnvois().filter((id) => id !== userId);
    if (!autres.length) return null;
    const comptes = localAuthStorage.getOfflineUsers();
    const noms = autres.map((id) => comptes.find((u) => u.id === id)?.nom || `n° ${id}`).join(', ');
    return `Des ventes ou des versements de ${noms} ne sont pas encore envoyés depuis cette tablette. `
      + `${noms} doit d'abord se connecter avec Internet pour les envoyer (ou clôturer sa journée). `
      + 'Ensuite, vous pourrez vous connecter.';
  },

  getPendingCount(): number {
    // Tablette partagée : ventes et versements du revendeur connecté seulement
    return state.pendingClients.length + mesEnAttente();
  },

  getVentesByUser(userId: number): LocalVente[] {
    return state.ventes.filter((vente) => vente.user === userId);
  },

  getPaiementsByVente(venteId: number): LocalPaiement[] {
    return state.paiements.filter((paiement) => paiement.id_vente === venteId);
  },

  getRemainingAmount(venteId: number): number {
    const vente = state.ventes.find((item) => item.id === venteId);
    if (!vente) {
      return 0;
    }
    return Math.max(0, Number(vente.montant) - totalPaidForVente(venteId));
  },

  async clearLocalDevData(): Promise<void> {
    await localDataStorage.clearAllBusinessData();
    await localDataStorage.clearPendingData();
    await loadFromLocal();
  },

  async deleteClient(clientId: number, token?: string): Promise<void> {
    const hasLocalVente = state.ventes.some((vente) => vente.id_client === clientId);
    if (hasLocalVente) {
      throw new Error('Suppression impossible: ce client a des ventes en local.');
    }

    if (clientId > 0) {
      if (!token) {
        throw new Error('Connexion requise pour verifier et supprimer ce client sur le serveur.');
      }
      await mobileDataService.deleteClient(token, clientId);
    }

    state.clients = state.clients.filter((client) => client.id !== clientId);
    state.pendingClients = state.pendingClients.filter((client) => client.id_local !== clientId);
    await persistBusinessData();
    await persistPendingData();
  },
};
