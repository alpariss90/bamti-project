// Numéro du bon : mêmes règles que le serveur (services/stockEau.js)
import { describe, expect, test } from 'vitest';

import { codeDepuisQR, codeValide, formaterCode, normaliserCode } from '@/services/code';

describe('numéro du bon', () => {
  test('saisie avec espaces ou tirets : chiffres seuls', () => {
    expect(normaliserCode(' 48210 93756 ')).toBe('4821093756');
    expect(normaliserCode('48210-93756')).toBe('4821093756');
  });

  test('clavier AZERTY sans Maj : converti', () => {
    expect(normaliserCode('(-è_çà&é"\'')).toBe('5678901234');
  });

  test('10 chiffres exactement', () => {
    expect(codeValide('4821093756')).toBe(true);
    expect(codeValide('482109375')).toBe(false);
    expect(codeValide('48210937561')).toBe(false);
  });

  test('affichage en deux groupes', () => {
    expect(formaterCode('4821093756')).toBe('48210 93756');
  });

  test('QR d’un bon BAMTI : numéro ; autre QR : refusé', () => {
    expect(codeDepuisQR('4821093756')).toBe('4821093756');
    expect(codeDepuisQR('https://exemple.com/page')).toBeNull();
    expect(codeDepuisQR('')).toBeNull();
  });
});
