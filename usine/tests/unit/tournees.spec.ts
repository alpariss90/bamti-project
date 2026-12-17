// Tournées (Étape 3, fonctionnalité 6) : règles du départ et du retour, appels au serveur, compteur de l'onglet
// Livraisons, libellés de « Mes opérations »
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ongletsVisibles } from '@/services/onglets';
import {
  calculRetourTournee,
  chargeParDefaut,
  erreurChargement,
  libelleMouvement,
  ligneBloquee,
  retireEnPartie,
  totalLigne,
} from '@/services/regles';
import { session } from '@/services/session';
import {
  actualiserCompteurTournees,
  compteurTournees,
  depart,
  lireCode,
  lireTournee,
  listeTournees,
  retour,
} from '@/services/tournees';

const ALI = { id: 1, client: 'Boutique Ali', prevu: 100, reste: 100, charge: 100 };
const HALIMA = { id: 2, client: 'Maison Halima', prevu: 60, reste: 40, charge: 40 };

describe('départ', () => {
  test('par défaut tout le prévu, au plus le reste (client passé à l’usine)', () => {
    expect(chargeParDefaut(ALI)).toBe(100);
    expect(chargeParDefaut(HALIMA)).toBe(40);
    expect(retireEnPartie(ALI)).toBe(false);
    expect(retireEnPartie(HALIMA)).toBe(true);
  });

  test('chaque ligne de 0 au reste, au moins un sachet', () => {
    expect(erreurChargement([ALI, HALIMA], { 1: 100, 2: 0 })).toBeNull();
    expect(erreurChargement([ALI, HALIMA], { 1: 100, 2: 41 })).toBe(
      'Maison Halima : il ne reste que 40 sachet(s) à livrer.',
    );
    expect(erreurChargement([ALI, HALIMA], { 1: '', 2: 10 })).toContain('Boutique Ali : tapez un nombre entier');
    expect(erreurChargement([ALI, HALIMA], { 1: 0, 2: 0 })).toBe('Rien à charger : toutes les lignes sont à 0.');
  });
});

// Bonus clients F5 : ligne de commande = toute la ligne (bonus compris) ou rien, au départ comme au retour
const CMD = { id: 4, client: 'Boutique Sani', prevu: 100, bonus: 6, a_charger: 106, reste: 106, charge: 106, tout_ou_rien: true };
const CMD_RETIREE = { ...CMD, id: 5, client: 'Maison Awa', reste: 80 };

describe('commande : tout ou rien (bonus F5)', () => {
  test('ligne entière = prévu + bonus ; chargée en entier par défaut ; bloquée (0) si retirée en partie', () => {
    expect(totalLigne(CMD)).toBe(106);
    expect(totalLigne(ALI)).toBe(100); // ancien serveur : pas d'a_charger
    expect(chargeParDefaut(CMD)).toBe(106);
    expect(ligneBloquee(CMD)).toBe(false);
    expect(chargeParDefaut(CMD_RETIREE)).toBe(0);
    expect(ligneBloquee(CMD_RETIREE)).toBe(true);
    expect(retireEnPartie(CMD_RETIREE)).toBe(true);
    expect(ligneBloquee(HALIMA)).toBe(false); // réservation / ancien serveur : saisie libre
  });

  test('départ : 0 ou la ligne entière ; retirée en partie : 0 seulement', () => {
    expect(erreurChargement([CMD], { 4: 106 })).toBeNull();
    expect(erreurChargement([CMD, ALI], { 4: 0, 1: 100 })).toBeNull();
    expect(erreurChargement([CMD], { 4: 100 })).toBe('Boutique Sani : chargez toute la commande (106 sachets) ou rien.');
    expect(erreurChargement([CMD_RETIREE, ALI], { 5: 80, 1: 100 })).toContain('Maison Awa : il ne reste que 80 sachet(s) sur ce bon');
    expect(erreurChargement([CMD_RETIREE, ALI], { 5: 0, 1: 100 })).toBeNull();
  });

  test('retour : tout livré (0) ou tout revenu ; partiel refusé', () => {
    expect(calculRetourTournee([CMD], { 4: 0 })).toMatchObject({ complet: true, livre: 106, ramene: 0 });
    expect(calculRetourTournee([CMD], { 4: 106 })).toMatchObject({ complet: true, livre: 0, ramene: 106 });
    const partiel = calculRetourTournee([CMD], { 4: 6 });
    expect(partiel.complet).toBe(false);
    expect(partiel.erreur).toBe('Boutique Sani : pas de retour partiel pour une commande (tout livré ou tout revenu).');
    expect(partiel.livreParLigne[4]).toBeNull();
  });
});

describe('retour : on tape ce qui revient, le livré se calcule', () => {
  test('livré par ligne et totaux', () => {
    const c = calculRetourTournee([ALI, HALIMA], { 1: 0, 2: 15 });
    expect(c).toMatchObject({ complet: true, erreur: null, ramene: 15, livre: 125, livreParLigne: { 1: 100, 2: 25 } });
  });

  test('ligne vide : pas complet, livré « — » (null) ; revenu > chargé refusé', () => {
    const vide = calculRetourTournee([ALI, HALIMA], { 1: 0 });
    expect(vide.complet).toBe(false);
    expect(vide.erreur).toBe('Maison Halima : tapez ce qui revient (0 si tout est livré).');
    expect(vide.livreParLigne[2]).toBeNull();
    expect(calculRetourTournee([ALI], { 1: 101 }).erreur).toBe('Boutique Ali : 101 revenu(s) pour 100 chargé(s).');
  });

  test('ligne non chargée : rien à taper, compte 0', () => {
    const c = calculRetourTournee([ALI, { id: 3, client: 'Mosquée', charge: 0 }], { 1: 5 });
    expect(c).toMatchObject({ complet: true, livre: 95, livreParLigne: { 3: 0 } });
  });

  test('« Mes opérations » : libellés du départ et du retour de tournée', () => {
    expect(libelleMouvement('depart_tournee')).toBe('Départ tournée');
    expect(libelleMouvement('retour_tournee')).toBe('Retour tournée');
  });

  test('l’onglet s’appelle « Livraisons »', () => {
    expect(ongletsVisibles(['scan.consulter']).find((o) => o.nom === 'revendeurs')?.titre).toBe('Livraisons');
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
const LISTE = {
  success: true,
  date: '2026-11-27',
  a_charger: [{ code: '4821093756', clients: 2, sachets: 160 }],
  a_rentrer: [
    { code: '1111122222', clients: 3, sachets: 300 },
    { code: '3333344444', clients: 1, sachets: 50 },
  ],
};

beforeEach(() => {
  appels.length = 0;
  compteurTournees.value = 0;
  Object.assign(session, {
    token: 'jeton-test',
    user: { id: 1, nom: 'A', login: 'a', profil: 'usine' },
    droits: ['scan.consulter', 'stock.scanner'],
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('appels au serveur', () => {
  test('code scanné : bon ou tournée', async () => {
    serveur(200, { success: true, type: 'tournee', code: '4821093756' });
    expect(await lireCode('4821093756')).toBe('tournee');
    expect(appels[0].url).toContain('/api/scan/lire/4821093756');
  });

  test('lecture, départ (quantités + uuid), retour (revenus + commentaire)', async () => {
    serveur(200, { success: true, data: { code: '4821093756', statut: 'preparee' } });
    expect((await lireTournee('4821093756')).statut).toBe('preparee');

    serveur(200, { success: true, deja_enregistre: false, message: 'ok', data: { statut: 'partie' } });
    await depart('4821093756', { 1: 100, 2: 40 }, UUID);
    expect(appels[1].url).toContain('/api/scan/tournees/4821093756/depart');
    expect(corps(1)).toEqual({ uuid: UUID, quantites: { 1: 100, 2: 40 } });

    serveur(200, { success: true, deja_enregistre: false, message: 'ok', data: { statut: 'rentree' } });
    await retour('4821093756', { 1: 0, 2: 15 }, 'Halima absente', UUID);
    expect(appels[2].url).toContain('/retour');
    expect(corps(2)).toEqual({ uuid: UUID, ramenes: { 1: 0, 2: 15 }, commentaire: 'Halima absente' });
  });

  test('refus du serveur : message clair', async () => {
    serveur(400, { success: false, message: 'Cette tournée est déjà partie.' });
    await expect(depart('4821093756', {}, UUID)).rejects.toThrow('déjà partie');
  });

  test('liste et compteur de l’onglet Livraisons (usine) ; gestionnaire : pas de compteur ni d’appel', async () => {
    serveur(200, LISTE);
    const l = await listeTournees();
    expect(l.a_rentrer).toHaveLength(2);
    expect(compteurTournees.value).toBe(3);

    session.droits = ['scan.consulter'];
    appels.length = 0;
    await actualiserCompteurTournees();
    expect(appels).toHaveLength(0);
    expect(compteurTournees.value).toBe(0);
  });
});
