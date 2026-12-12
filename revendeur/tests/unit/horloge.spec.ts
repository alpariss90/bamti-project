// Contrôle de la date, de l'heure et du fuseau du téléphone (2026-12-12, même règle que « BAMTI Usine ») :
// plus de 5 minutes d'écart avec le serveur, ou autre fuseau que celui du Niger → connexion en ligne refusée,
// puis écran bloquant pendant la session (chaque réponse du serveur revérifie).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { controleHorloge, horloge, noterHeureServeur } from '@/services/horloge';
import { apiRequest } from '@/services/http';
import { authStore } from '@/stores/auth';

const MAINTENANT = new Date('2026-12-12T09:47:00Z'); // 10 h 47 à Niamey
const fuseauTelephone = -MAINTENANT.getTimezoneOffset(); // fuseau de la machine de test
const ilYaMinutes = (m: number) => new Date(MAINTENANT.getTime() - m * 60000).toISOString();

describe('contrôle de l’horloge', () => {
  test('même heure (à 5 minutes près) et même fuseau : rien à dire', () => {
    expect(controleHorloge(MAINTENANT.toISOString(), fuseauTelephone, MAINTENANT)).toBeNull();
    expect(controleHorloge(ilYaMinutes(4), fuseauTelephone, MAINTENANT)).toBeNull();
    expect(controleHorloge(ilYaMinutes(-4), fuseauTelephone, MAINTENANT)).toBeNull();
  });

  test('plus de 5 minutes d’écart : message avec l’heure du téléphone et celle du serveur (heure du Niger)', () => {
    const m = controleHorloge(ilYaMinutes(-155), 60, MAINTENANT); // serveur en avance de 2 h 35
    expect(m).toContain("La date ou l'heure du téléphone est fausse");
    expect(m).toContain('serveur : 12/12 13:22');
    expect(controleHorloge(ilYaMinutes(6), fuseauTelephone, MAINTENANT)).not.toBeNull();
  });

  test('mauvaise date (même heure, autre jour) : refusée', () => {
    expect(controleHorloge(ilYaMinutes(-24 * 60), fuseauTelephone, MAINTENANT)).toContain('fausse');
    expect(controleHorloge(ilYaMinutes(24 * 60), fuseauTelephone, MAINTENANT)).toContain('fausse');
  });

  test('bonne heure mais autre fuseau que celui du Niger : refusée', () => {
    const m = controleHorloge(MAINTENANT.toISOString(), fuseauTelephone + 120, MAINTENANT);
    expect(m).toContain('Le fuseau horaire du téléphone');
  });

  test('pas d’heure du serveur (serveur pas encore mis à jour) : pas de blocage', () => {
    expect(controleHorloge(undefined, undefined, MAINTENANT)).toBeNull();
  });

  test('pendant la session : chaque réponse revérifie et bloque / débloque', () => {
    noterHeureServeur({ heure_serveur: ilYaMinutes(-60), fuseau_minutes: fuseauTelephone }, MAINTENANT);
    expect(horloge.fausse).toBe(true);
    noterHeureServeur({ heure_serveur: MAINTENANT.toISOString(), fuseau_minutes: fuseauTelephone }, MAINTENANT);
    expect(horloge.fausse).toBe(false);
    expect(horloge.message).toBe('');
  });
});

// ── Avec le serveur ──
function serveur(corps: Record<string, unknown>, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } }))),
  );
}

const ALI = { id: 7, nom: 'Ali', login: 'ali', telephone: '', profil: 'revendeur', isActive: true, password_hash: 'x' };
const reponseConnexion = (heure: string) => ({
  success: true, token: 'jeton-ali', user: ALI, offline_users: [ALI],
  heure_serveur: heure, fuseau_minutes: -new Date().getTimezoneOffset(),
});

beforeEach(() => {
  localStorage.clear();
  authStore.logout();
  Object.assign(horloge, { fausse: false, message: '' });
});
afterEach(() => vi.unstubAllGlobals());

describe('à la connexion et pendant la session', () => {
  test('heure du téléphone fausse : la session ne s’ouvre pas, message clair, pas de repli hors ligne', async () => {
    serveur(reponseConnexion(new Date(Date.now() + 3 * 3600 * 1000).toISOString()));
    await expect(authStore.login('ali', 'secret', true)).rejects.toThrow("La date ou l'heure du téléphone est fausse");
    expect(authStore.state.isAuthenticated).toBe(false);
    expect(localStorage.getItem('bamti.revendeur.auth.cache')).toBeNull();
  });

  test('bonne heure : la session s’ouvre', async () => {
    serveur(reponseConnexion(new Date().toISOString()));
    const r = await authStore.login('ali', 'secret', true);
    expect(r.mode).toBe('online');
    expect(authStore.state.user?.id).toBe(7);
    expect(horloge.fausse).toBe(false);
  });

  test('une réponse du serveur avec une heure éloignée bloque l’écran ; la bonne heure le débloque', async () => {
    serveur({ success: true, heure_serveur: new Date(Date.now() - 2 * 86400000).toISOString(), fuseau_minutes: -new Date().getTimezoneOffset() });
    await apiRequest('/api/mobile/journee', { method: 'GET', token: 't' });
    expect(horloge.fausse).toBe(true);
    serveur({ success: true, heure_serveur: new Date().toISOString(), fuseau_minutes: -new Date().getTimezoneOffset() });
    await apiRequest('/api/mobile/journee', { method: 'GET', token: 't' });
    expect(horloge.fausse).toBe(false);
  });

  test('même une réponse d’erreur revérifie l’horloge', async () => {
    serveur({ success: false, message: 'Refusé', heure_serveur: new Date(Date.now() + 3600000).toISOString(), fuseau_minutes: -new Date().getTimezoneOffset() }, 400);
    await expect(apiRequest('/api/mobile/journee')).rejects.toThrow('Refusé');
    expect(horloge.fausse).toBe(true);
  });
});
