// Services de l'usine (fonctionnalité 4, 2026-12-12) : état du service gardé au nom de la personne, écran bloquant,
// « Terminer mon service » (en ligne, tout envoyé d'abord, refus à retirer d'abord), annulation de la fin, refus
// « SERVICE_FERME » qui relit l'état, gestionnaire jamais bloqué
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { connecter, deconnecter } from '@/services/auth';
import { ajouterOperation, chargerFile, enAttente, file, memoriserJeton } from '@/services/file';
import { apiRequest } from '@/services/http';
import {
  annulerFinService,
  appliquerEtat,
  blocage,
  chargerService,
  etatService,
  rafraichirService,
  terminerService,
  type EtatService,
} from '@/services/service';
import { fermerSession, ouvrirSession, session } from '@/services/session';

type Reponse = { status?: number; corps: unknown } | 'reseau';
const appels: { url: string; init?: RequestInit }[] = [];
let routes: Record<string, (init?: RequestInit) => Reponse> = {};

beforeEach(() => {
  localStorage.clear();
  appels.length = 0;
  routes = {};
  chargerFile();
  fermerSession();
  chargerService();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      appels.push({ url, init });
      // Le chemin le plus long d'abord (/service/terminer avant /service)
      const cle = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((c) => url.includes(c));
      const r = cle ? routes[cle](init) : { status: 404, corps: { message: 'inconnu' } };
      if (r === 'reseau') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(
        new Response(JSON.stringify(r.corps), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } }),
      );
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const jeton = (id: number) => `x.${btoa(JSON.stringify({ id, exp: Math.floor(Date.now() / 1000) + 7 * 86400 }))}.${id}`;
const MALAN = { id: 3, nom: 'Malan', login: 'malan', profil: 'usine' as const };
const ISSA = { id: 4, nom: 'Issa', login: 'issa', profil: 'usine' as const };
const CHEF = { id: 9, nom: 'Chef', login: 'chef', profil: 'gestionnaire' as const };
function connecterComme(u: typeof MALAN | typeof CHEF) {
  const t = jeton(u.id);
  ouvrirSession(t, u, ['scan.consulter', 'stock.scanner', 'stock_sachet.produire', 'stock.perte']);
  memoriserJeton(u.id, t, session.expireLe, u.nom);
}

const OUVERT: EtatService = {
  actif: true,
  soumis: true,
  service: { id: 7, statut: 'ouvert', ouvert_le: '2026-12-12T07:00:00.000Z', fin_demandee_le: null },
};
const FIN: EtatService = {
  actif: true,
  soumis: true,
  service: { id: 7, statut: 'fin_demandee', ouvert_le: '2026-12-12T07:00:00.000Z', fin_demandee_le: '2026-12-12T15:00:00.000Z' },
};
const SANS: EtatService = { actif: true, soumis: true, service: null };
const etatServeur = (etat: EtatService, message = '') => () => ({ corps: { success: true, message, etat } });

const production = (n: number) =>
  ajouterOperation({ uuid: `00000000-0000-4000-8000-00000000000${n}`, type: 'production', quantite: 100, date_operation: new Date().toISOString(), date_production: '2026-12-12' });

describe('état du service et écran bloquant', () => {
  test('à la connexion : état reçu du serveur ; pas de service → « ferme », service ouvert → rien ne bloque', async () => {
    routes['/auth/login'] = () => ({ corps: { success: true, token: jeton(3), user: MALAN, droits: [], service: SANS } });
    routes['/sync'] = () => ({ corps: { resultats: { acceptes: [], anomalies: [], erreurs: [] } } });
    routes['/bons-ouverts'] = () => ({ corps: { success: true, data: { genere_le: '', bons: [] } } });
    routes['/service'] = etatServeur(SANS);
    await connecter('malan', 'secret');
    expect(blocage()).toBe('ferme');

    appliquerEtat(OUVERT);
    expect(blocage()).toBeNull();
  });

  test('règle arrêtée, ou ancien serveur sans état : jamais bloqué', async () => {
    connecterComme(MALAN);
    appliquerEtat({ actif: false, soumis: false, service: null });
    expect(blocage()).toBeNull();
    appliquerEtat(undefined);
    expect(blocage()).toBeNull();
  });

  test('gestionnaire : jamais soumis', () => {
    connecterComme(CHEF);
    appliquerEtat({ actif: true, soumis: false, service: null });
    expect(blocage()).toBeNull();
  });

  test('état gardé au nom de la personne : repris au redémarrage (hors ligne), ignoré pour une autre personne', () => {
    connecterComme(MALAN);
    appliquerEtat(FIN);
    Object.assign(etatService, { actif: false, soumis: false, service: null, idUser: null });
    chargerService();
    expect(blocage()).toBe('fin_demandee');

    deconnecter();
    connecterComme(ISSA);
    chargerService();
    expect(etatService.idUser).toBeNull();
    expect(blocage()).toBeNull(); // Issa : son état viendra du serveur (connexion)
  });

  test('« Vérifier » : relit l’état sur le serveur ; sans réseau l’état gardé reste', async () => {
    connecterComme(MALAN);
    appliquerEtat(SANS);
    routes['/service'] = etatServeur(OUVERT);
    await rafraichirService();
    expect(blocage()).toBeNull();

    routes['/service'] = () => 'reseau';
    await expect(rafraichirService()).rejects.toThrow();
    expect(blocage()).toBeNull();
  });

  test('une opération refusée « SERVICE_FERME » relit l’état (écran affiché)', async () => {
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    routes['/production'] = () => ({ status: 403, corps: { success: false, code: 'SERVICE_FERME', message: 'Votre service n’est pas ouvert' } });
    routes['/service'] = etatServeur(SANS);
    await expect(apiRequest('/api/scan/production', { method: 'POST', token: session.token, body: {} })).rejects.toThrow('pas ouvert');
    await vi.waitFor(() => expect(blocage()).toBe('ferme'));
  });
});

describe('Terminer mon service', () => {
  test('envoie d’abord ce qui attend sur la tablette, puis demande la fin → écran « fin demandée »', async () => {
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    production(1);
    routes['/production'] = () => ({ corps: { success: true } });
    routes['/service/terminer'] = etatServeur(FIN, 'Fin de service demandée');
    expect(await terminerService()).toContain('Fin de service demandée');
    const ordre = appels.map((a) => a.url.replace(/^.*\/api\/scan/, ''));
    expect(ordre.indexOf('/production')).toBeLessThan(ordre.indexOf('/service/terminer'));
    expect(enAttente(3)).toHaveLength(0);
    expect(blocage()).toBe('fin_demandee');
  });

  test('une opération n’a pas pu partir : fin refusée, rien demandé au serveur', async () => {
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    production(1);
    routes['/production'] = () => ({ status: 500, corps: { message: 'Erreur serveur.' } });
    await expect(terminerService()).rejects.toThrow('1 opération est encore sur la tablette');
    expect(appels.some((a) => a.url.includes('/service/terminer'))).toBe(false);
    expect(blocage()).toBeNull();
  });

  test('une opération refusée : à retirer d’abord', async () => {
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    production(1);
    routes['/production'] = () => ({ status: 400, corps: { message: 'Date de production trop ancienne.' } });
    await expect(terminerService()).rejects.toThrow('retirez-la de la liste');
    expect(file.operations[0].statut).toBe('refusee');
    expect(appels.some((a) => a.url.includes('/service/terminer'))).toBe(false);
  });

  test('les opérations d’une autre personne ne bloquent pas la fin', async () => {
    connecterComme(ISSA);
    production(1); // Issa, pas de réseau pour lui ensuite : son jeton est gardé
    deconnecter();
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    routes['/production'] = () => ({ status: 500, corps: { message: 'Erreur serveur.' } });
    routes['/service/terminer'] = etatServeur(FIN);
    await terminerService();
    expect(blocage()).toBe('fin_demandee');
    expect(enAttente(4)).toHaveLength(1);
  });

  test('sans Internet : refusé avec un message clair', async () => {
    connecterComme(MALAN);
    appliquerEtat(OUVERT);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(terminerService()).rejects.toThrow('Il faut Internet pour terminer votre service');
    vi.restoreAllMocks();
  });
});

describe('Annuler la fin', () => {
  test('acceptée : on peut retravailler', async () => {
    connecterComme(MALAN);
    appliquerEtat(FIN);
    routes['/service/annuler-fin'] = etatServeur(OUVERT, 'Fin de service annulée');
    expect(await annulerFinService()).toContain('annulée');
    expect(blocage()).toBeNull();
  });

  test('déjà confirmée par le gestionnaire : message du serveur, écran « pas ouvert »', async () => {
    connecterComme(MALAN);
    appliquerEtat(FIN);
    routes['/service/annuler-fin'] = () => ({ status: 400, corps: { message: 'Votre service a déjà été fermé par le gestionnaire' } });
    routes['/service'] = etatServeur(SANS);
    await expect(annulerFinService()).rejects.toThrow('déjà été fermé');
    expect(blocage()).toBe('ferme');
  });
});
