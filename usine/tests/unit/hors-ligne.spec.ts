// Mode hors ligne (fonctionnalité 8) : copie des bons, opérations gardées sur le téléphone, envoi automatique au nom
// de chaque personne (même déconnectée), refus définitifs, déconnexion toujours possible
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { deconnecter } from '@/services/auth';
import { lireBonOuLocal, retirerOuGarder, type Bon } from '@/services/bons';
import { appliquer, bonLocal, copieBons, statutDe, type BonOuvert } from '@/services/bonsLocaux';
import {
  ajouterOperation,
  attendentConnexion,
  chargerFile,
  enAttente,
  envoyerFile,
  file,
  memoriserJeton,
  retirerDeLaListe,
} from '@/services/file';
import { fermerSession, ouvrirSession, session } from '@/services/session';
import { perdreOuGarder, produireOuGarder } from '@/services/stock';

// ── Serveur simulé : chaque chemin répond, ou « reseau » (pas de connexion) ──
type Reponse = { status?: number; corps: unknown } | 'reseau';
const appels: { url: string; init?: RequestInit }[] = [];
let routes: Record<string, (init?: RequestInit) => Reponse> = {};

beforeEach(() => {
  localStorage.clear();
  appels.length = 0;
  routes = {};
  chargerFile();
  Object.assign(copieBons, { genereLe: '', bons: [] });
  fermerSession();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      appels.push({ url, init });
      const cle = Object.keys(routes).find((c) => url.includes(c));
      const r = cle ? routes[cle](init) : { status: 404, corps: { message: 'inconnu' } };
      if (r === 'reseau') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(
        new Response(JSON.stringify(r.corps), {
          status: r.status ?? 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const jeton = (id: number, joursRestants = 7) => {
  const exp = Math.floor(Date.now() / 1000) + joursRestants * 86400;
  return `x.${btoa(JSON.stringify({ id, exp }))}.${id}`;
};
const MALAN = { id: 3, nom: 'Malan', login: 'malan', profil: 'usine' as const };
const ISSA = { id: 4, nom: 'Issa', login: 'issa', profil: 'usine' as const };
function connecterComme(u: typeof MALAN, jours = 7) {
  const t = jeton(u.id, jours);
  ouvrirSession(t, u, ['scan.consulter', 'stock.scanner', 'stock_sachet.produire', 'stock.perte']);
  memoriserJeton(u.id, t, session.expireLe, u.nom);
  return t;
}
const corps = (i: number) => JSON.parse(String(appels[i].init?.body));
const auth = (i: number) => (appels[i].init?.headers as Record<string, string>).Authorization;
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const BON: BonOuvert = {
  code: '4821093756',
  origine_type: 'vente',
  origine_id: 1284,
  beneficiaire: 'Moussa Ali',
  quantite_due: 100,
  quantite_enlevee: 40,
  reste: 60,
  statut: 'partiel',
  date_bon: '2026-11-26',
  est_revendeur: false,
};

describe('copie des bons sur le téléphone', () => {
  test('statut et reste recalculés après un retrait ou un retour', () => {
    expect(appliquer(BON, 'enlever', 60)).toMatchObject({ quantite_enlevee: 100, reste: 0, statut: 'solde' });
    expect(appliquer(BON, 'retourner', 40)).toMatchObject({ quantite_enlevee: 0, reste: 100, statut: 'ouvert' });
    expect(statutDe(100, 30)).toBe('partiel');
  });

  test('bon lu hors ligne : copie + opérations encore sur le téléphone (bloque un deuxième retrait)', () => {
    connecterComme(MALAN);
    ajouterOperation({
      uuid: uuid(1),
      type: 'enlever',
      code: BON.code,
      quantite: 60,
      date_operation: new Date().toISOString(),
    });
    const b = bonLocal(BON.code, [BON]);
    expect(b).toMatchObject({ code_affiche: '48210 93756', origine: 'Vente n° 1284', reste: 0, statut: 'solde' });
    expect(b?.dernier_retrait).toMatchObject({ quantite: 60, par: 'Malan' });
    expect(bonLocal('0000000000', [BON])).toBeNull();
  });

  test('sans réseau : le bon vient de la copie ; bon inconnu : message clair', async () => {
    connecterComme(MALAN);
    copieBons.bons = [BON];
    copieBons.genereLe = '2026-11-26T09:42:00Z';
    routes['/api/scan/bons/'] = () => 'reseau';
    const l = await lireBonOuLocal(BON.code);
    expect(l).toMatchObject({ local: true, copieDu: '2026-11-26T09:42:00Z' });
    expect(l.bon.reste).toBe(60);
    await expect(lireBonOuLocal('1111122222')).rejects.toThrow('pas encore sur le téléphone');
  });
});

describe('opérations gardées sur le téléphone', () => {
  test('retrait sans réseau : gardé avec son uuid, l’auteur et l’heure ; reste baissé à l’écran', async () => {
    connecterComme(MALAN);
    routes['/api/scan/bons/enlever'] = () => 'reseau';
    routes['/api/scan/sync'] = () => 'reseau';
    const bon = bonLocal(BON.code, [BON]) as Bon;
    const r = await retirerOuGarder(bon, 20, uuid(1));
    expect(r.local).toBe(true);
    expect(r.bon.reste).toBe(40);
    expect(enAttente()).toHaveLength(1);
    expect(enAttente()[0]).toMatchObject({
      uuid: uuid(1),
      type: 'enlever',
      quantite: 20,
      id_user: 3,
      nom_user: 'Malan',
    });
    expect(JSON.parse(localStorage.getItem('bamti_usine_file') || '[]')).toHaveLength(1); // survit au redémarrage
  });

  test('avec réseau : envoyé directement, rien ne reste sur le téléphone', async () => {
    connecterComme(MALAN);
    routes['/api/scan/bons/enlever'] = () => ({ corps: { success: true, data: { ...BON, reste: 40 } } });
    const r = await retirerOuGarder(bonLocal(BON.code, [BON]) as Bon, 20, uuid(1));
    expect(r.local).toBe(false);
    expect(enAttente()).toHaveLength(0);
  });

  test('production et perte sans réseau : gardées', async () => {
    connecterComme(MALAN);
    routes['/api/scan/production'] = () => 'reseau';
    routes['/api/scan/pertes'] = () => 'reseau';
    const p = await produireOuGarder({
      uuid: uuid(2),
      quantite: 1500,
      date_production: '2026-11-25',
      observation: 'nuit',
    });
    const q = await perdreOuGarder({ uuid: uuid(3), quantite: 12, motif: 'Mauvaise soudure' });
    expect(p.local && q.local).toBe(true);
    expect(enAttente().map((o) => o.type)).toEqual(['production', 'perte']);
    expect(enAttente()[0]).toMatchObject({ date_production: '2026-11-25', observation: 'nuit' });
  });

  test('refus du serveur (pas une coupure) : rien n’est gardé, le message s’affiche', async () => {
    connecterComme(MALAN);
    routes['/api/scan/bons/enlever'] = () => ({ status: 400, corps: { message: 'Il ne reste que 60 sachet(s).' } });
    await expect(retirerOuGarder(bonLocal(BON.code, [BON]) as Bon, 70, uuid(1))).rejects.toThrow('ne reste que 60');
    expect(enAttente()).toHaveLength(0);
  });
});

describe('envoi automatique', () => {
  test('retraits et retours en un envoi groupé, production et pertes une par une ; tout est retiré', async () => {
    connecterComme(MALAN);
    const t = new Date().toISOString();
    ajouterOperation({ uuid: uuid(1), type: 'enlever', code: BON.code, quantite: 20, date_operation: t });
    ajouterOperation({
      uuid: uuid(2),
      type: 'retourner',
      code: BON.code,
      quantite: 5,
      motif: 'Erreur au retrait',
      date_operation: t,
    });
    ajouterOperation({
      uuid: uuid(3),
      type: 'production',
      quantite: 1500,
      date_production: '2026-11-26',
      observation: '',
      date_operation: t,
    });
    ajouterOperation({ uuid: uuid(4), type: 'perte', quantite: 12, motif: 'Mauvaise soudure', date_operation: t });
    routes['/api/scan/sync'] = () => ({
      corps: { success: true, resultats: { acceptes: [uuid(1), uuid(2)], anomalies: [], erreurs: [] } },
    });
    routes['/api/scan/production'] = () => ({ corps: { success: true, deja_recu: false } });
    routes['/api/scan/pertes'] = () => ({ corps: { success: true, deja_recu: false } });
    await envoyerFile();
    expect(enAttente()).toHaveLength(0);
    expect(appels.map((a) => a.url.replace(/.*\/api\/scan/, ''))).toEqual(['/sync', '/production', '/pertes']);
    expect(corps(0).operations).toEqual([
      { uuid: uuid(1), type: 'enlever', code: BON.code, quantite: 20, date_operation: t },
      { uuid: uuid(2), type: 'retourner', code: BON.code, quantite: 5, motif: 'Erreur au retrait', date_operation: t },
    ]);
    expect(corps(1)).toMatchObject({ uuid: uuid(3), quantite: 1500, date_operation: t });
    expect(file.dernierEnvoi).not.toBe('');
  });

  test('toujours pas de réseau : rien ne se perd', async () => {
    connecterComme(MALAN);
    ajouterOperation({
      uuid: uuid(1),
      type: 'enlever',
      code: BON.code,
      quantite: 20,
      date_operation: new Date().toISOString(),
    });
    routes['/api/scan/sync'] = () => 'reseau';
    await envoyerFile();
    expect(enAttente()).toHaveLength(1);
  });

  test('refus définitif : gardé en rouge avec le motif, plus renvoyé ; retiré seulement à la demande', async () => {
    connecterComme(MALAN);
    ajouterOperation({
      uuid: uuid(1),
      type: 'enlever',
      code: BON.code,
      quantite: 20,
      date_operation: new Date().toISOString(),
    });
    ajouterOperation({
      uuid: uuid(2),
      type: 'production',
      quantite: 10,
      date_production: '2026-11-01',
      observation: '',
      date_operation: new Date().toISOString(),
    });
    routes['/api/scan/sync'] = () => ({
      corps: {
        success: true,
        resultats: {
          acceptes: [],
          anomalies: [],
          erreurs: [{ uuid: uuid(1), message: 'Opération de plus de 7 jours' }],
        },
      },
    });
    routes['/api/scan/production'] = () => ({
      status: 400,
      corps: { message: 'Date de production : aujourd’hui ou hier seulement.' },
    });
    await envoyerFile();
    expect(enAttente()).toHaveLength(0);
    expect(file.operations.map((o) => [o.statut, o.message])).toEqual([
      ['refusee', 'Opération de plus de 7 jours'],
      ['refusee', 'Date de production : aujourd’hui ou hier seulement.'],
    ]);
    retirerDeLaListe(uuid(1));
    expect(file.operations).toHaveLength(1);
  });

  test('Malan déconnecté (pause), Issa connecté : les opérations de Malan partent à son nom à lui', async () => {
    connecterComme(MALAN);
    const jetonMalan = session.token;
    routes['/api/scan/bons/enlever'] = () => 'reseau';
    routes['/api/scan/sync'] = () => 'reseau';
    await retirerOuGarder(bonLocal(BON.code, [BON]) as Bon, 20, uuid(1));
    await envoyerFile(); // l'envoi lancé après la saisie se termine (toujours pas de réseau)
    deconnecter(); // toujours possible
    expect(session.token).toBe('');

    const jetonIssa = connecterComme(ISSA);
    routes['/api/scan/sync'] = () => ({
      corps: { success: true, resultats: { acceptes: [uuid(1)], anomalies: [], erreurs: [] } },
    });
    appels.length = 0;
    await envoyerFile();
    expect(enAttente()).toHaveLength(0);
    expect(auth(0)).toBe(`Bearer ${jetonMalan}`);
    expect(auth(0)).not.toBe(`Bearer ${jetonIssa}`);
    expect(session.user?.id).toBe(4); // la session d'Issa n'est pas touchée
  });

  test('jeton de Malan expiré : ses opérations attendent sa connexion, et la tablette le dit', async () => {
    connecterComme(MALAN);
    ajouterOperation({
      uuid: uuid(1),
      type: 'enlever',
      code: BON.code,
      quantite: 20,
      date_operation: new Date().toISOString(),
    });
    memoriserJeton(3, jeton(3), Date.now() - 1000, 'Malan'); // expiré
    fermerSession();
    connecterComme(ISSA);
    await envoyerFile();
    expect(appels).toHaveLength(0);
    expect(enAttente()).toHaveLength(1);
    expect(attendentConnexion()).toEqual([{ nom: 'Malan', nombre: 1 }]);

    // Malan se reconnecte : ses opérations partent
    connecterComme(MALAN);
    routes['/api/scan/sync'] = () => ({
      corps: { success: true, resultats: { acceptes: [uuid(1)], anomalies: [], erreurs: [] } },
    });
    await envoyerFile();
    expect(enAttente()).toHaveLength(0);
    expect(attendentConnexion()).toEqual([]);
  });

  test('jeton refusé par le serveur (401) pour une autre personne : la session courante reste ouverte', async () => {
    connecterComme(MALAN);
    ajouterOperation({
      uuid: uuid(1),
      type: 'enlever',
      code: BON.code,
      quantite: 20,
      date_operation: new Date().toISOString(),
    });
    fermerSession();
    connecterComme(ISSA);
    routes['/api/scan/sync'] = () => ({ status: 401, corps: { message: 'Session expirée' } });
    await envoyerFile();
    expect(session.user?.id).toBe(4);
    expect(attendentConnexion()).toEqual([{ nom: 'Malan', nombre: 1 }]);
  });

  test('plus rien en attente : le jeton gardé est oublié à la déconnexion', async () => {
    connecterComme(MALAN);
    deconnecter();
    expect(JSON.parse(localStorage.getItem('bamti_usine_jetons') || '{}')).toEqual({});
  });
});
