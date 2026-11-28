// Revendeurs (fonctionnalité 6) : calcul en direct du retour du soir (mêmes règles que le serveur), retard,
// bon pas à charger, compteur de l'onglet, appels au serveur
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { calculRetour, entierOuNul, raisonPasACharger, retardRetour } from '@/services/regles';
import {
  actualiserCompteur,
  chargerBon,
  compteurRevendeurs,
  enregistrerRetour,
  listeDuJour,
  nombreAFaire,
  preparerRetour,
} from '@/services/revendeurs';
import { session } from '@/services/session';

const DROITS_USINE = ['scan.consulter', 'journees_revendeur.charger', 'journees_revendeur.retour'];
const ATTENDU = { doit_ramener: 30, bonus: 10 };
const saisie = (
  ramene: unknown,
  bonusRamene: unknown,
  bonus: 'correct' | 'manque' | '' = 'correct',
  manqueBonus: unknown = null,
) => ({ ramene, bonusRamene, bonus, manqueBonus });

describe('calcul du retour du soir', () => {
  test('tout est juste : ni dette ni surplus', () => {
    const c = calculRetour(ATTENDU, saisie(30, 10));
    expect(c).toMatchObject({
      complet: true,
      erreur: null,
      manqueSachets: 0,
      manqueBonus: 0,
      dette: 0,
      surplus: 0,
      anomalie: false,
    });
  });

  test('il manque des sachets et du bonus : dette = les deux', () => {
    const c = calculRetour(ATTENDU, saisie(25, 7, 'manque', 3));
    expect(c).toMatchObject({ complet: true, manqueSachets: 5, manqueBonus: 3, dette: 8, surplus: 0 });
  });

  test('plus que prévu (sachets et bonus) : surplus en anomalie, pas de dette', () => {
    const c = calculRetour(ATTENDU, saisie(32, 11));
    expect(c).toMatchObject({ dette: 0, surplus: 3, anomalie: true });
  });

  test('« 0 » est accepté (rien ramené)', () => {
    const c = calculRetour(ATTENDU, saisie('0', '0', 'manque', '10'));
    expect(c).toMatchObject({ complet: true, manqueSachets: 30, manqueBonus: 10, dette: 40 });
  });

  test('champs manquants ou invalides : message du premier champ à corriger', () => {
    expect(calculRetour(ATTENDU, saisie('', 10)).erreur).toContain('sachets ramenés');
    expect(calculRetour(ATTENDU, saisie(-1, 10)).erreur).toContain('sachets ramenés');
    expect(calculRetour(ATTENDU, saisie(30, 2.5)).erreur).toContain('bonus ramené');
    expect(calculRetour(ATTENDU, saisie(30, 10, '')).erreur).toContain('Bonus correct');
    expect(calculRetour(ATTENDU, saisie(30, 10, 'manque', 0)).erreur).toContain('1 ou plus');
    expect(calculRetour(ATTENDU, saisie(30, 10, 'manque', '')).complet).toBe(false);
  });

  test('aperçu pendant la saisie : le manque s’affiche dès que le premier champ est tapé', () => {
    const c = calculRetour(ATTENDU, saisie(20, null, ''));
    expect(c.complet).toBe(false);
    expect(c.manqueSachets).toBe(10);
    expect(c.dette).toBe(10);
  });

  test('entier positif ou nul', () => {
    expect(entierOuNul('0')).toBe(0);
    expect(entierOuNul(' 12 ')).toBe(12);
    for (const v of [null, '', -1, 1.5, 'abc']) expect(entierOuNul(v)).toBeNull();
  });
});

describe('retour en retard', () => {
  test('aujourd’hui : rien ; hier : « hier » ; avant : la date', () => {
    expect(retardRetour('2026-11-26', '2026-11-26')).toBeNull();
    expect(retardRetour('2026-11-25', '2026-11-26')).toBe('hier');
    expect(retardRetour('2026-11-23', '2026-11-26')).toBe('du 23/11');
    expect(retardRetour('2026-11-30', '2026-12-01')).toBe('hier');
  });
});

describe('bon de revendeur absent des « À charger »', () => {
  test('raison selon le statut du bon', () => {
    expect(raisonPasACharger({ statut: 'solde', est_revendeur: true })).toBe('Ce chargement a déjà été fait.');
    expect(raisonPasACharger({ statut: 'cloture', est_revendeur: true })).toContain('clôturé');
    expect(raisonPasACharger({ statut: 'annule', est_revendeur: true })).toContain('annulé');
    expect(raisonPasACharger({ statut: 'ouvert', est_revendeur: true })).toContain('pas encore été validée');
    expect(raisonPasACharger({ statut: 'ouvert', est_revendeur: false })).toContain('pas un bon de revendeur');
  });
});

describe('compteur de l’onglet Revendeurs', () => {
  const liste = { a_charger: [{}, {}], retours_a_faire: [{}] } as never;

  test('usine : à charger + retours à faire', () => {
    expect(nombreAFaire(liste, DROITS_USINE)).toBe(3);
  });

  test('gestionnaire (consultation) : pas de compteur', () => {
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
const LISTE = {
  success: true,
  date: '2026-11-26',
  a_charger: [
    {
      id_chargement: 1,
      revendeur: 'Ali',
      quantite: 100,
      bonus: 4,
      total: 104,
      code: '4821093756',
      code_affiche: '48210 93756',
    },
  ],
  charges: [],
  retours_a_faire: [{ id_journee: 7, revendeur: 'Awa', date: '2026-11-25', cloture_par: 'revendeur' }],
};

beforeEach(() => {
  appels.length = 0;
  compteurRevendeurs.value = 0;
  Object.assign(session, {
    token: 'jeton-test',
    user: { id: 1, nom: 'A', login: 'a', profil: 'usine' },
    droits: DROITS_USINE,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('appels au serveur', () => {
  test('liste du jour : jeton envoyé, compteur mis à jour', async () => {
    serveur(200, LISTE);
    const l = await listeDuJour();
    expect(l.a_charger).toHaveLength(1);
    expect(appels[0].url).toContain('/api/scan/revendeurs');
    expect((appels[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer jeton-test');
    expect(compteurRevendeurs.value).toBe(2);
  });

  test('chargement : numéro du bon envoyé', async () => {
    serveur(200, {
      success: true,
      message: 'ok',
      data: { revendeur: 'Ali', quantite: 100, bonus: 4, total: 104, statut: 'chargee' },
    });
    const r = await chargerBon('4821093756');
    expect(r.data.total).toBe(104);
    expect(appels[0].url).toContain('/api/scan/revendeurs/charger');
    expect(appels[0].init?.method).toBe('POST');
    expect(JSON.parse(String(appels[0].init?.body))).toEqual({ code: '4821093756' });
  });

  test('chargement refusé : message du serveur', async () => {
    serveur(400, { success: false, message: 'Ce chargement a déjà été fait.' });
    await expect(chargerBon('4821093756')).rejects.toThrow('déjà été fait');
  });

  test('retour : préparation puis enregistrement', async () => {
    serveur(200, { success: true, data: { id_journee: 7, doit_ramener: 30 } });
    expect((await preparerRetour(7)).doit_ramener).toBe(30);
    expect(appels[0].url).toContain('/api/scan/revendeurs/retour/7');

    serveur(200, { success: true, message: 'ok', data: { dette: 5 } });
    const corps = { ramene: 25, bonus_ramene: 10, bonus: 'correct' as const, manque_bonus: null, commentaire: '' };
    const r = await enregistrerRetour(7, corps);
    expect(r.data.dette).toBe(5);
    expect(appels[1].init?.method).toBe('POST');
    expect(JSON.parse(String(appels[1].init?.body))).toEqual(corps);
  });

  test('compteur : hors ligne, on garde le dernier connu ; sans droit d’action, aucun appel', async () => {
    compteurRevendeurs.value = 4;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await actualiserCompteur();
    expect(compteurRevendeurs.value).toBe(4);

    serveur(200, LISTE);
    session.droits = ['scan.consulter'];
    await actualiserCompteur();
    expect(appels).toHaveLength(0);
    expect(compteurRevendeurs.value).toBe(0);
  });
});
