// Règles de l'écran du bon : double remise, blocages, retour possible, quantité, motif du retour
import { describe, expect, test } from 'vitest';

import { alerteDoubleRemise, blocageRetrait, erreurQuantite, motifRetour, retourPossible } from '@/services/regles';

const MAINTENANT = new Date('2026-11-26T10:00:00Z').getTime();
const ilYa = (minutes: number) => new Date(MAINTENANT - minutes * 60000).toISOString();

describe('alerte de double remise (moins de 30 min)', () => {
  test('dernier retrait il y a 4 min : alerte avec quantité et auteur', () => {
    const texte = alerteDoubleRemise({ dernier_retrait: { date: ilYa(4), par: 'Ali', quantite: 20 } }, MAINTENANT);
    expect(texte).toBe('Déjà 20 sachet(s) retiré(s) il y a 4 min par Ali.');
  });

  test('il y a 30 min ou plus, ou jamais retiré : pas d’alerte', () => {
    expect(
      alerteDoubleRemise({ dernier_retrait: { date: ilYa(30), par: 'Ali', quantite: 20 } }, MAINTENANT),
    ).toBeNull();
    expect(alerteDoubleRemise({ dernier_retrait: null }, MAINTENANT)).toBeNull();
  });

  test('à l’instant : « 1 min » au moins', () => {
    expect(alerteDoubleRemise({ dernier_retrait: { date: ilYa(0), par: null, quantite: 5 } }, MAINTENANT)).toBe(
      'Déjà 5 sachet(s) retiré(s) il y a 1 min.',
    );
  });
});

describe('blocage du retrait', () => {
  const bon = { statut: 'ouvert' as const, reste: 50, est_revendeur: false };

  test('bon ouvert ou partiel avec un reste : retrait possible', () => {
    expect(blocageRetrait(bon)).toBeNull();
    expect(blocageRetrait({ ...bon, statut: 'partiel' })).toBeNull();
  });

  test('soldé, annulé, clôturé, revendeur : bloqué avec la raison', () => {
    expect(blocageRetrait({ ...bon, statut: 'solde', reste: 0 })).toContain('soldé');
    expect(blocageRetrait({ ...bon, statut: 'annule' })).toContain('annulé');
    expect(blocageRetrait({ ...bon, statut: 'cloture' })).toContain('clôturé');
    expect(blocageRetrait({ ...bon, est_revendeur: true })).toContain('onglet Revendeurs');
  });
});

describe('retour possible', () => {
  test('seulement s’il y a eu un retrait, hors bon clôturé ou de revendeur', () => {
    expect(retourPossible({ statut: 'partiel', quantite_enlevee: 20, est_revendeur: false })).toBe(true);
    expect(retourPossible({ statut: 'solde', quantite_enlevee: 50, est_revendeur: false })).toBe(true);
    expect(retourPossible({ statut: 'ouvert', quantite_enlevee: 0, est_revendeur: false })).toBe(false);
    expect(retourPossible({ statut: 'cloture', quantite_enlevee: 50, est_revendeur: false })).toBe(false);
    expect(retourPossible({ statut: 'partiel', quantite_enlevee: 50, est_revendeur: true })).toBe(false);
  });
});

describe('quantité saisie', () => {
  test('entier entre 1 et le maximum', () => {
    expect(erreurQuantite(40, 50, 'retirer')).toBeNull();
    expect(erreurQuantite('50', 50, 'retirer')).toBeNull();
  });

  test('au-delà du reste (retrait) ou du retiré (retour) : message clair', () => {
    expect(erreurQuantite(51, 50, 'retirer')).toBe('Il ne reste que 50 sachet(s) sur ce bon.');
    expect(erreurQuantite(21, 20, 'ramener')).toBe('Seulement 20 sachet(s) ont été retirés sur ce bon.');
  });

  test('vide, zéro, négatif, décimal : refusé', () => {
    for (const v of [null, '', 0, -3, 2.5, 'abc'])
      expect(erreurQuantite(v, 50, 'retirer')).toBe('Tapez un nombre entier de sachets.');
  });
});

describe('motif du retour (obligatoire)', () => {
  test('choix rapide gardé tel quel', () => {
    expect(motifRetour('Erreur au retrait', '')).toBe('Erreur au retrait');
    expect(motifRetour('Le client a rendu des sachets', '')).toBe('Le client a rendu des sachets');
  });

  test('« Autre » : la précision est obligatoire', () => {
    expect(motifRetour('Autre', '  ')).toBeNull();
    expect(motifRetour('Autre', ' sac déchiré au départ ')).toBe('Autre : sac déchiré au départ');
  });

  test('aucun choix : refusé', () => {
    expect(motifRetour('', 'texte')).toBeNull();
  });
});
