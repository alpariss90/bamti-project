// Appels au serveur (services/http.ts) : sans réseau, un message clair en français au lieu de « Failed to fetch ».
import { afterEach, describe, expect, test, vi } from 'vitest';
import { apiRequest, ApiError, MESSAGE_SANS_CONNEXION } from '@/services/http';

afterEach(() => { vi.unstubAllGlobals(); });

describe('serveur injoignable', () => {
  test('« Failed to fetch » devient un message clair', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const appel = apiRequest('/api/mobile/journee', { method: 'GET', token: 'jeton' });
    await expect(appel).rejects.toBeInstanceOf(ApiError);
    await expect(apiRequest('/api/mobile/journee')).rejects.toThrow(MESSAGE_SANS_CONNEXION);
  });

  test('une erreur du serveur garde son message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ message: 'Journée clôturée' }) }));
    await expect(apiRequest('/api/mobile/journee')).rejects.toThrow('Journée clôturée');
  });
});
