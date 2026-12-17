// Bouton « retour » d'Android (services/boutonRetour.ts) : la règle, sans téléphone
import { describe, expect, test } from 'vitest';

import { DELAI_QUITTER_MS, actionRetour } from '@/services/boutonRetour';

describe('bouton retour', () => {
  test('connexion : le premier appui avertit', () => {
    expect(actionRetour('/login', null, 10_000)).toBe('avertir');
  });

  test('connexion : un second appui dans les 2 secondes quitte', () => {
    expect(actionRetour('/login', 10_000, 10_000 + 500)).toBe('quitter');
    expect(actionRetour('/login', 10_000, 10_000 + DELAI_QUITTER_MS)).toBe('quitter');
  });

  test('connexion : un second appui trop tard avertit de nouveau', () => {
    expect(actionRetour('/login', 10_000, 10_000 + DELAI_QUITTER_MS + 1)).toBe('avertir');
  });

  test("accueil : rien, même après un appui sur l'écran de connexion", () => {
    expect(actionRetour('/home', null, 10_000)).toBe('rien');
    expect(actionRetour('/home', 9_900, 10_000)).toBe('rien');
  });

  test('autres écrans : retour normal', () => {
    expect(actionRetour('/ventes', null, 10_000)).toBe('normal');
  });
});
