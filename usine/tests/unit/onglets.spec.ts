// Onglets du bas selon les droits renvoyés par le serveur à la connexion
import { describe, expect, test } from 'vitest';

import { ongletPermis, ongletsVisibles } from '@/services/onglets';

// Droits réels renvoyés par POST /api/scan/auth/login (voir server/tests/serveur/scan-api.test.js)
const DROITS_USINE = [
  'scan.consulter',
  'stock.scanner',
  'journees_revendeur.charger',
  'journees_revendeur.retour',
  'stock_sachet.produire',
  'stock.perte',
  'stock.inventaire',
];
const DROITS_GESTIONNAIRE = ['scan.consulter', 'stock.inventaire', 'stock.perte', 'stock_sachet.produire'];

const noms = (droits: string[]) => ongletsVisibles(droits).map((o) => o.nom);

describe('onglets', () => {
  test('usine : les cinq onglets', () => {
    expect(noms(DROITS_USINE)).toEqual(['accueil', 'scanner', 'revendeurs', 'stock', 'moi']);
  });

  test('gestionnaire : les cinq aussi (scanner et revendeurs en consultation, stock en secours)', () => {
    expect(noms(DROITS_GESTIONNAIRE)).toEqual(['accueil', 'scanner', 'revendeurs', 'stock', 'moi']);
  });

  test('aucun droit : accueil et moi seulement', () => {
    expect(noms([])).toEqual(['accueil', 'moi']);
    expect(ongletPermis('scanner', [])).toBe(false);
    expect(ongletPermis('moi', [])).toBe(true);
  });

  test('seul le droit de produire suffit pour l’onglet Stock', () => {
    expect(ongletPermis('stock', ['stock_sachet.produire'])).toBe(true);
  });
});
