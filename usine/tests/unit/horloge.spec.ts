// Contrôle de la date, de l'heure et du fuseau de la tablette (fonctionnalité 8)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { connecter } from '@/services/auth';
import { controleHorloge, horloge, noterHeureServeur } from '@/services/horloge';
import { apiRequest } from '@/services/http';
import { fermerSession, session } from '@/services/session';

const MAINTENANT = new Date('2026-11-26T09:47:00Z'); // 10 h 47 à Niamey
const fuseauTablette = -MAINTENANT.getTimezoneOffset(); // fuseau de la machine de test
const ilYaMinutes = (m: number) => new Date(MAINTENANT.getTime() - m * 60000).toISOString();

describe('contrôle de l’horloge', () => {
  test('même heure (à 5 minutes près) et même fuseau : rien à dire', () => {
    expect(controleHorloge(MAINTENANT.toISOString(), fuseauTablette, MAINTENANT)).toBeNull();
    expect(controleHorloge(ilYaMinutes(4), fuseauTablette, MAINTENANT)).toBeNull();
    expect(controleHorloge(ilYaMinutes(-4), fuseauTablette, MAINTENANT)).toBeNull();
  });

  test('plus de 5 minutes d’écart : message avec l’heure de la tablette et celle du serveur (heure du Niger)', () => {
    const m = controleHorloge(ilYaMinutes(-155), 60, MAINTENANT); // serveur en avance de 2 h 35
    expect(m).toContain("La date ou l'heure de la tablette est fausse");
    expect(m).toContain('serveur : 26/11 13:22');
    expect(controleHorloge(ilYaMinutes(6), fuseauTablette, MAINTENANT)).not.toBeNull();
  });

  test('mauvaise date (même heure, autre jour) : refusée', () => {
    expect(controleHorloge(ilYaMinutes(-24 * 60), fuseauTablette, MAINTENANT)).toContain('fausse');
  });

  test('bonne heure mais autre fuseau que celui du Niger : refusée', () => {
    const m = controleHorloge(MAINTENANT.toISOString(), fuseauTablette + 120, MAINTENANT);
    expect(m).toContain('fuseau horaire');
    expect(m).toContain(`UTC+${(fuseauTablette + 120) / 60}`);
  });

  test('pas d’heure du serveur (ancienne version) : pas de blocage', () => {
    expect(controleHorloge(undefined, undefined, MAINTENANT)).toBeNull();
  });

  test('pendant la session : chaque réponse revérifie et bloque / débloque', () => {
    noterHeureServeur({ heure_serveur: ilYaMinutes(-60), fuseau_minutes: fuseauTablette }, MAINTENANT);
    expect(horloge.fausse).toBe(true);
    noterHeureServeur({ heure_serveur: MAINTENANT.toISOString(), fuseau_minutes: fuseauTablette }, MAINTENANT);
    expect(horloge.fausse).toBe(false);
    expect(horloge.message).toBe('');
  });
});

// ── Avec le serveur ──
function serveur(corps: Record<string, unknown>, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } })),
    ),
  );
}
const jeton = () => {
  const exp = Math.floor(Date.now() / 1000) + 7 * 86400;
  return `x.${btoa(JSON.stringify({ id: 3, exp }))}.y`;
};

beforeEach(() => {
  localStorage.clear();
  fermerSession();
  Object.assign(horloge, { fausse: false, message: '' });
});
afterEach(() => vi.unstubAllGlobals());

describe('à la connexion et pendant la session', () => {
  const user = { id: 3, nom: 'Malan', login: 'malan', profil: 'usine' };

  test('heure de la tablette fausse : la session ne s’ouvre pas, message clair', async () => {
    const enAvance = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    serveur({
      success: true,
      token: jeton(),
      user,
      droits: [],
      heure_serveur: enAvance,
      fuseau_minutes: fuseauTablette,
    });
    await expect(connecter('malan', 'secret')).rejects.toThrow("Réglez la date et l'heure");
    expect(session.token).toBe('');
  });

  test('heure juste : connexion ouverte', async () => {
    serveur({
      success: true,
      token: jeton(),
      user,
      droits: [],
      heure_serveur: new Date().toISOString(),
      fuseau_minutes: -new Date().getTimezoneOffset(),
    });
    await connecter('malan', 'secret');
    expect(session.user?.id).toBe(3);
  });

  test('toute réponse du serveur (même une erreur) met à jour le contrôle', async () => {
    serveur({ success: false, message: 'x', heure_serveur: new Date(Date.now() - 3600 * 1000).toISOString() }, 400);
    await apiRequest('/api/scan/stock').catch(() => undefined);
    expect(horloge.fausse).toBe(true);
  });
});
