import { apiRequest } from '@/services/http';
import type { BootstrapResponse, SyncPayload, SyncResponse, RecetteResponse, EtatJourneeResponse, CommandesResponse } from '@/types/data';

export const mobileDataService = {
  // ── Commandes livrées par les revendeurs (Internet obligatoire) ──
  commandes(token: string): Promise<CommandesResponse> {
    return apiRequest<CommandesResponse>('/api/mobile/commandes', { method: 'GET', token });
  },
  prendreCommande(token: string, id: number): Promise<CommandesResponse> {
    return apiRequest<CommandesResponse>(`/api/mobile/commandes/${id}/prendre`, { method: 'POST', token });
  },
  renoncerCommande(token: string, id: number): Promise<CommandesResponse> {
    return apiRequest<CommandesResponse>(`/api/mobile/commandes/${id}/renoncer`, { method: 'POST', token });
  },

  bootstrap(token: string): Promise<BootstrapResponse> {
    return apiRequest<BootstrapResponse>('/api/mobile/bootstrap', {
      method: 'GET',
      token,
    });
  },

  sync(token: string, payload: SyncPayload): Promise<SyncResponse> {
    return apiRequest<SyncResponse>('/api/mobile/sync', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  deleteClient(token: string, clientId: number): Promise<{ success: boolean; message: string }> {
    return apiRequest<{ success: boolean; message: string }>(`/api/mobile/clients/${clientId}`, {
      method: 'DELETE',
      token,
    });
  },

  recetteJour(token: string): Promise<RecetteResponse> {
    return apiRequest<RecetteResponse>('/api/mobile/recette/jour', {
      method: 'GET',
      token,
    });
  },

  recettePeriode(token: string, dateDebut: string, dateFin: string): Promise<RecetteResponse> {
    return apiRequest<RecetteResponse>(
      `/api/mobile/recette/periode?date_debut=${dateDebut}&date_fin=${dateFin}`,
      { method: 'GET', token }
    );
  },

  // ── Journée du revendeur (Étape 1 bis) : chaque appel renvoie l'état du jour à jour ──
  journee(token: string, date?: string): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>(`/api/mobile/journee${date ? `?date=${date}` : ''}`, { method: 'GET', token });
  },

  demander(token: string, quantite: number, uuid: string): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/demande', {
      method: 'POST', token, body: JSON.stringify({ quantite, uuid }),
    });
  },

  modifierDemande(token: string, quantite: number): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/demande', {
      method: 'PUT', token, body: JSON.stringify({ quantite }),
    });
  },

  annulerDemande(token: string): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/demande', { method: 'DELETE', token });
  },

  cloturer(
    token: string,
    corps: { date?: string; id_destinataire?: number | null; montant?: number; commentaire?: string }
  ): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/cloturer', {
      method: 'POST', token, body: JSON.stringify(corps),
    });
  },

  annulerRemise(token: string, date?: string): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/remise/annuler', {
      method: 'POST', token, body: JSON.stringify({ date }),
    });
  },

  renvoyerRemise(
    token: string,
    corps: { date?: string; id_destinataire: number; montant: number; commentaire?: string }
  ): Promise<EtatJourneeResponse> {
    return apiRequest<EtatJourneeResponse>('/api/mobile/journee/remise/renvoyer', {
      method: 'POST', token, body: JSON.stringify(corps),
    });
  },

  restore(token: string): Promise<BootstrapResponse> {
    return apiRequest<BootstrapResponse>('/api/mobile/restore', {
      method: 'GET',
      token,
    });
  },
};
