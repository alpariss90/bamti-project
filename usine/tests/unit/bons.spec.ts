// Appels au serveur pour les bons : lecture, retrait (uuid anti-doublon), retour avec motif, mes opérations
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { lireBon, mesOperations, nouvelUuid, ramener, retirer } from '@/services/bons';
import { session } from '@/services/session';

const appels: { url: string; init?: RequestInit }[] = [];

function serveur(status: number, corps: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      appels.push({ url, init });
      return Promise.resolve(
        new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } }),
      );
    }),
  );
}

const corpsEnvoye = (i = 0) => JSON.parse(String(appels[i].init?.body));

beforeEach(() => {
  appels.length = 0;
  Object.assign(session, { token: 'jeton-test', user: { id: 1, nom: 'A', login: 'a', profil: 'usine' }, droits: [] });
});

afterEach(() => vi.unstubAllGlobals());

describe('bons', () => {
  test('lecture : numéro dans l’adresse, jeton envoyé', async () => {
    serveur(200, { success: true, data: { code: '4821093756', reste: 60 } });
    const bon = await lireBon('4821093756');
    expect(bon.reste).toBe(60);
    expect(appels[0].url).toContain('/api/scan/bons/4821093756');
    expect((appels[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer jeton-test');
  });

  test('bon introuvable : message du serveur', async () => {
    serveur(404, { success: false, message: 'Bon introuvable. Vérifiez le numéro.' });
    await expect(lireBon('0000000000')).rejects.toThrow('Bon introuvable');
  });

  test('retrait : code, quantité, uuid et heure de l’opération', async () => {
    serveur(200, { success: true, deja_enregistre: false, data: { reste: 20 } });
    const uuid = nouvelUuid();
    await retirer('4821093756', 40, uuid);
    expect(appels[0].url).toContain('/api/scan/bons/enlever');
    expect(appels[0].init?.method).toBe('POST');
    expect(corpsEnvoye()).toMatchObject({ code: '4821093756', quantite: 40, uuid });
    expect(Number.isNaN(Date.parse(corpsEnvoye().date_operation))).toBe(false);
  });

  test('double appui : le même uuid est renvoyé, le serveur ne compte qu’une fois', async () => {
    serveur(200, { success: true, deja_enregistre: true, data: { reste: 20 } });
    const uuid = nouvelUuid();
    await retirer('4821093756', 40, uuid);
    const r = await retirer('4821093756', 40, uuid);
    expect(corpsEnvoye(0).uuid).toBe(corpsEnvoye(1).uuid);
    expect(r.deja_enregistre).toBe(true);
  });

  test('retour : motif envoyé', async () => {
    serveur(200, { success: true, deja_enregistre: false, data: { reste: 70 } });
    await ramener('4821093756', 20, 'Erreur au retrait', nouvelUuid());
    expect(appels[0].url).toContain('/api/scan/bons/retourner');
    expect(corpsEnvoye()).toMatchObject({ quantite: 20, motif: 'Erreur au retrait' });
  });

  test('refus du serveur (dépassement) : message clair', async () => {
    serveur(400, { success: false, message: 'Il ne reste que 100 sachet(s) sur ce bon.' });
    await expect(retirer('4821093756', 101, nouvelUuid())).rejects.toThrow('ne reste que 100');
  });

  test('mes opérations du jour', async () => {
    serveur(200, { success: true, data: [{ uuid: 'u1', type: 'enlevement', quantite: 40 }] });
    const ops = await mesOperations();
    expect(ops).toHaveLength(1);
    expect(appels[0].url).toContain('/api/scan/mes-operations');
  });

  test('uuid au bon format, différent à chaque fois', () => {
    const a = nouvelUuid();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(nouvelUuid()).not.toBe(a);
  });
});
