// Onglet Stock (fonctionnalité 7) : règles de saisie (production, pertes, inventaire) et appels au serveur
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '@/services/http';
import {
  dateProduction,
  ecartTexte,
  erreurComptage,
  erreurNombre,
  libelleMouvement,
  MOTIFS_PERTE,
  motifPerte,
} from '@/services/regles';
import { session } from '@/services/session';
import {
  perdre,
  pertesDuJour,
  produire,
  productionsDuJour,
  validerInventaire,
  verifierInventaire,
} from '@/services/stock';

describe('règles de saisie', () => {
  test('quantité produite ou perdue : entier ≥ 1, sans maximum', () => {
    expect(erreurNombre(12000)).toBeNull();
    expect(erreurNombre('35')).toBeNull();
    for (const v of [null, '', 0, -2, 1.5, 'abc']) expect(erreurNombre(v)).toBe('Tapez un nombre entier de sachets.');
  });

  test('comptage d’inventaire : 0 accepté, négatif ou décimal refusé', () => {
    expect(erreurComptage(0)).toBeNull();
    expect(erreurComptage('4200')).toBeNull();
    for (const v of [null, '', -1, 2.5]) expect(erreurComptage(v)).toContain('sachets comptés');
  });

  test('motif de perte : même liste que le web ; « Autre » à préciser', () => {
    expect(MOTIFS_PERTE).toContain('Sachets percés / éclatés');
    expect(MOTIFS_PERTE[MOTIFS_PERTE.length - 1]).toBe('Autre');
    expect(motifPerte('Mauvaise soudure', '')).toBe('Mauvaise soudure');
    expect(motifPerte('Autre', ' ')).toBeNull();
    expect(motifPerte('Autre', ' rats ')).toBe('Autre : rats');
    expect(motifPerte('', 'x')).toBeNull();
  });

  test('date de production : aujourd’hui ou hier (jour local)', () => {
    const maintenant = new Date(2026, 10, 26, 1, 30); // 26/11 à 1 h 30 (travail de nuit)
    expect(dateProduction('aujourdhui', maintenant)).toBe('2026-11-26');
    expect(dateProduction('hier', maintenant)).toBe('2026-11-25');
    expect(dateProduction('hier', new Date(2026, 11, 1, 8))).toBe('2026-11-30');
  });

  test('écart d’inventaire : signe et milliers', () => {
    expect(ecartTexte(1200)).toBe('+1 200');
    expect(ecartTexte(-30)).toBe('-30');
    expect(ecartTexte(0)).toBe('0');
  });

  test('« Mes opérations » : la production a son libellé', () => {
    expect(libelleMouvement('production')).toBe('Production');
  });
});

// ── Appels au serveur ──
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
const corps = (i = 0) => JSON.parse(String(appels[i].init?.body));
const UUID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

beforeEach(() => {
  appels.length = 0;
  Object.assign(session, {
    token: 'jeton-test',
    user: { id: 1, nom: 'A', login: 'a', profil: 'usine' },
    droits: [],
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('appels au serveur', () => {
  test('production : uuid, quantité, date, observation et heure de la saisie', async () => {
    serveur(200, { success: true, deja_recu: false, message: 'ok', data: { id: 1, quantite: 1200 } });
    const r = await produire({ uuid: UUID, quantite: 1200, date_production: '2026-11-26', observation: 'machine 2' });
    expect(r.deja_recu).toBe(false);
    expect(appels[0].url).toContain('/api/scan/production');
    expect(appels[0].init?.method).toBe('POST');
    expect(corps()).toMatchObject({
      uuid: UUID,
      quantite: 1200,
      date_production: '2026-11-26',
      observation: 'machine 2',
    });
    expect(Number.isNaN(Date.parse(corps().date_operation))).toBe(false);
  });

  test('production déjà reçue (même uuid) : signalée', async () => {
    serveur(200, { success: true, deja_recu: true, message: 'déjà', data: { id: 1 } });
    expect(
      (await produire({ uuid: UUID, quantite: 5, date_production: '2026-11-26', observation: '' })).deja_recu,
    ).toBe(true);
  });

  test('date trop ancienne : message du serveur', async () => {
    serveur(400, { success: false, message: 'Date de production : aujourd’hui ou hier seulement.' });
    await expect(produire({ uuid: UUID, quantite: 5, date_production: '2026-11-20', observation: '' })).rejects.toThrow(
      'aujourd’hui ou hier',
    );
  });

  test('listes du jour : production et pertes avec le total', async () => {
    serveur(200, { success: true, date: '2026-11-26', total: 2400, data: [{ id: 1, quantite: 2400 }] });
    expect((await productionsDuJour()).total).toBe(2400);
    serveur(200, { success: true, date: '2026-11-26', total: 35, data: [] });
    expect((await pertesDuJour()).total).toBe(35);
    expect(appels[0].url).toContain('/api/scan/production');
    expect(appels[1].url).toContain('/api/scan/pertes');
    expect(appels[1].init?.method ?? 'GET').toBe('GET');
  });

  test('perte : uuid, quantité, motif', async () => {
    serveur(200, {
      success: true,
      deja_recu: false,
      message: 'ok',
      data: { id: 3, quantite: 12, motif: 'Mauvaise soudure' },
    });
    await perdre({ uuid: UUID, quantite: 12, motif: 'Mauvaise soudure' });
    expect(appels[0].url).toContain('/api/scan/pertes');
    expect(corps()).toMatchObject({ uuid: UUID, quantite: 12, motif: 'Mauvaise soudure' });
  });

  test('inventaire : vérifier (nombre compté seulement) puis valider avec ce qui a été montré', async () => {
    serveur(200, { success: true, data: { stock_compte: 4200, stock_calcule: 4230, ecart: -30, uuid: UUID } });
    const v = await verifierInventaire(4200);
    expect(appels[0].url).toContain('/api/scan/inventaire/verifier');
    expect(corps(0)).toEqual({ stock_compte: 4200 });
    expect(v.ecart).toBe(-30);

    serveur(200, { success: true, deja_recu: false, message: 'ok', data: { id: 9, ecart: -30 } });
    await validerInventaire(v, 'magasin + camion');
    expect(appels[1].url).toContain('/api/scan/inventaire/valider');
    expect(corps(1)).toEqual({ uuid: UUID, stock_compte: 4200, stock_calcule: 4230, observation: 'magasin + camion' });
  });

  test('inventaire : le stock a bougé → erreur 409 à reconnaître (il faut recompter)', async () => {
    serveur(409, { success: false, message: 'Le stock a bougé depuis votre vérification : recomptez.' });
    const v = { stock_compte: 4200, stock_calcule: 4230, ecart: -30, uuid: UUID };
    const erreur = await validerInventaire(v, '').catch((e) => e);
    expect(erreur).toBeInstanceOf(ApiError);
    expect((erreur as ApiError).status).toBe(409);
    expect((erreur as ApiError).message).toContain('recomptez');
  });
});
