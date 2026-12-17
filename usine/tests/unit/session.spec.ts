// Connexion en ligne, session de 7 jours, session expirée, changement du mot de passe, déconnexion
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { changerMotDePasse, connecter, deconnecter } from '@/services/auth';
import { apiRequest, MESSAGE_SANS_CONNEXION } from '@/services/http';
import { chargerSession, estConnecte, expirationDuJeton, MESSAGE_SESSION_EXPIREE, session } from '@/services/session';

const JOUR = 24 * 3600 * 1000;

// Jeton JWT factice (seul le champ exp est lu par l'application)
function jeton(expireDansMs: number): string {
  const corps = btoa(JSON.stringify({ id: 1, exp: Math.floor((Date.now() + expireDansMs) / 1000) }));
  return `entete.${corps}.signature`;
}

const UTILISATEUR = { id: 1, nom: 'Agent Usine', login: 'usine1', profil: 'usine' as const };

function reponse(status: number, corps: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

beforeEach(() => {
  localStorage.clear();
  deconnecter();
  session.message = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('connexion', () => {
  test('réussie : session ouverte avec les droits, gardée pour le prochain démarrage', async () => {
    const token = jeton(7 * JOUR);
    const fetchMock = vi.fn(() =>
      reponse(200, { success: true, token, user: UTILISATEUR, droits: ['scan.consulter'] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await connecter(' usine1 ', 'secret');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/scan/auth/login'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ login: 'usine1', password: 'secret' }) }),
    );
    expect(estConnecte()).toBe(true);
    expect(session.droits).toEqual(['scan.consulter']);
    expect(session.expireLe).toBe(expirationDuJeton(token));

    // Redémarrage de l'application : la session reprend sans Internet
    Object.assign(session, { token: '', user: null, droits: [], expireLe: 0 });
    chargerSession();
    expect(estConnecte()).toBe(true);
    expect(session.user?.login).toBe('usine1');
  });

  test('refusée par le serveur : message du serveur, pas de session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(403, { success: false, message: 'Application réservée à l’usine et au gestionnaire.' })),
    );
    await expect(connecter('caissier', 'secret')).rejects.toThrow('réservée à l’usine');
    expect(estConnecte()).toBe(false);
  });

  test('sans Internet : message clair, pas de connexion hors ligne', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(connecter('usine1', 'secret')).rejects.toThrow(MESSAGE_SANS_CONNEXION);
    expect(estConnecte()).toBe(false);
  });

  test('champs vides : refusé sans appeler le serveur', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(connecter('  ', '')).rejects.toThrow('login et votre mot de passe');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('session expirée', () => {
  test('au démarrage, jeton expiré : session fermée avec un message', () => {
    localStorage.setItem(
      'bamti_usine_session',
      JSON.stringify({ token: jeton(-1000), user: UTILISATEUR, droits: [], expireLe: Date.now() - 1000 }),
    );
    chargerSession();
    expect(estConnecte()).toBe(false);
    expect(session.message).toBe(MESSAGE_SESSION_EXPIREE);
    expect(localStorage.getItem('bamti_usine_session')).toBeNull();
  });

  test('le serveur répond 401 : session fermée', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(200, { success: true, token: jeton(JOUR), user: UTILISATEUR, droits: [] })),
    );
    await connecter('usine1', 'secret');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(401, { success: false, message: 'Session expirée. Veuillez vous reconnecter.' })),
    );
    await expect(apiRequest('/api/scan/stock', { token: session.token })).rejects.toThrow('Session expirée');
    expect(estConnecte()).toBe(false);
    expect(session.message).toBe(MESSAGE_SESSION_EXPIREE);
  });

  test('un 403 (droit manquant) ne ferme pas la session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(200, { success: true, token: jeton(JOUR), user: UTILISATEUR, droits: [] })),
    );
    await connecter('usine1', 'secret');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(403, { success: false, message: 'Vous n’avez pas le droit de faire cette opération.' })),
    );
    await expect(apiRequest('/api/scan/bons-ouverts', { token: session.token })).rejects.toThrow('pas le droit');
    expect(estConnecte()).toBe(true);
  });
});

describe('changement du mot de passe', () => {
  beforeEach(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(200, { success: true, token: jeton(JOUR), user: UTILISATEUR, droits: [] })),
    );
    await connecter('usine1', 'secret');
  });

  test('envoyé au serveur avec le jeton', async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      reponse(200, { success: true, message: 'Mot de passe changé.' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await changerMotDePasse('secret', 'nouveau1', 'nouveau1')).toBe('Mot de passe changé.');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/scan/auth/change-password');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${session.token}`);
    expect(init?.body).toBe(JSON.stringify({ current_password: 'secret', new_password: 'nouveau1' }));
  });

  test('vérifications avant l’envoi : confirmation différente, trop court', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(changerMotDePasse('secret', 'nouveau1', 'nouveau2')).rejects.toThrow('pas les mêmes');
    await expect(changerMotDePasse('secret', 'abc', 'abc')).rejects.toThrow('au moins 4');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('mot de passe actuel faux : message du serveur, la session reste ouverte', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reponse(400, { success: false, message: 'Mot de passe actuel incorrect.' })),
    );
    await expect(changerMotDePasse('faux', 'nouveau1', 'nouveau1')).rejects.toThrow('actuel incorrect');
    expect(estConnecte()).toBe(true);
  });
});

test('déconnexion : session effacée du téléphone', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reponse(200, { success: true, token: jeton(JOUR), user: UTILISATEUR, droits: [] })),
  );
  await connecter('usine1', 'secret');
  deconnecter();
  expect(estConnecte()).toBe(false);
  expect(localStorage.getItem('bamti_usine_session')).toBeNull();
});
