// Sorties chauffeur (fonctionnalité 5) : saisie des sachets ramenés, compteur, blocage du retrait ordinaire
// (bon de sortie, y compris dans une ancienne copie hors ligne), appels au serveur
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { blocageRetrait, retourPossible } from '@/services/regles';
import { session } from '@/services/session';
import {
  actualiserCompteurSorties,
  chargerSortie,
  compteurSorties,
  erreurRamene,
  listeSorties,
  lireSortie,
  nombreAFaire,
  retourSortie,
} from '@/services/sorties';

const DROITS_USINE = ['scan.consulter', 'sorties.charger', 'sorties.retour'];

describe('sachets ramenés', () => {
  test('0 accepté, jusqu’au chargé', () => {
    expect(erreurRamene(0, 600)).toBeNull();
    expect(erreurRamene('150', 600)).toBeNull();
    expect(erreurRamene(600, 600)).toBeNull();
  });
  test('refus : vide, négatif, décimal, plus que le chargé', () => {
    expect(erreurRamene('', 600)).toContain('0 s’il n’en ramène aucun');
    expect(erreurRamene(null, 600)).toContain('Tapez');
    expect(erreurRamene(-1, 600)).toContain('Tapez');
    expect(erreurRamene(1.5, 600)).toContain('Tapez');
    expect(erreurRamene(601, 600)).toBe('Le chauffeur a chargé 600 sachet(s) : il ne peut pas en ramener 601.');
  });
});

describe('bon de sortie dans l’écran d’un bon', () => {
  const bon = { statut: 'ouvert' as const, reste: 50, est_revendeur: false, est_sortie: true };
  test('retrait ordinaire bloqué, pas de retour ordinaire', () => {
    expect(blocageRetrait(bon)).toContain('Livraisons → Sorties');
    expect(retourPossible({ statut: 'partiel', quantite_enlevee: 50, est_revendeur: false, est_sortie: true })).toBe(
      false,
    );
  });
});

describe('compteur', () => {
  const liste = { a_charger: [{}, {}], en_ville: [{}] } as never;
  test('usine : à charger + en ville ; gestionnaire : rien', () => {
    expect(nombreAFaire(liste, DROITS_USINE)).toBe(3);
    expect(nombreAFaire(liste, ['scan.consulter'])).toBe(0);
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

beforeEach(() => {
  appels.length = 0;
  compteurSorties.value = 0;
  Object.assign(session, {
    token: 'jeton-test',
    user: { id: 1, nom: 'A', login: 'a', profil: 'usine' },
    droits: DROITS_USINE,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('appels au serveur', () => {
  test('liste : jeton envoyé, compteur mis à jour', async () => {
    serveur(200, { success: true, date: '2026-12-25', a_charger: [{ id: 1 }], en_ville: [{ id: 2 }, { id: 3 }] });
    const l = await listeSorties();
    expect(l.en_ville).toHaveLength(2);
    expect(appels[0].url).toContain('/api/scan/sorties');
    expect((appels[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer jeton-test');
    expect(compteurSorties.value).toBe(3);
  });

  test('lecture, chargement (code + uuid), retour (ramenés, commentaire)', async () => {
    serveur(200, { success: true, data: { id: 4, statut: 'autorisee' } });
    expect((await lireSortie('4821093756')).id).toBe(4);
    expect(appels[0].url).toContain('/api/scan/sorties/4821093756');

    serveur(200, { success: true, message: 'ok', data: { id: 4, statut: 'chargee' } });
    await chargerSortie('4821093756', 'u-1');
    expect(appels[1].url).toContain('/api/scan/sorties/charger');
    expect(appels[1].init?.method).toBe('POST');
    expect(JSON.parse(String(appels[1].init?.body))).toEqual({ code: '4821093756', uuid: 'u-1' });

    serveur(200, { success: true, message: 'ok', data: { id: 4, statut: 'rentree' } });
    await retourSortie('4821093756', 150, 'tard', 'u-2');
    expect(appels[2].url).toContain('/api/scan/sorties/retour');
    expect(JSON.parse(String(appels[2].init?.body))).toEqual({
      code: '4821093756',
      ramene: 150,
      commentaire: 'tard',
      uuid: 'u-2',
    });
  });

  test('refus du serveur : son message', async () => {
    serveur(400, { success: false, message: 'Cette sortie a déjà été chargée.' });
    await expect(chargerSortie('4821093756', 'u')).rejects.toThrow('déjà été chargée');
  });

  test('compteur : hors ligne, on garde le dernier connu ; sans droit, aucun appel', async () => {
    compteurSorties.value = 2;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await actualiserCompteurSorties();
    expect(compteurSorties.value).toBe(2);

    serveur(200, {});
    session.droits = ['scan.consulter'];
    await actualiserCompteurSorties();
    expect(compteurSorties.value).toBe(0);
    expect(appels).toHaveLength(0);
  });
});
