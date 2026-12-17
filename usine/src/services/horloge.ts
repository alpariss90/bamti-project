// Contrôle de la date, de l'heure et du fuseau de la tablette (Étape 2, fonctionnalité 8, demande du 2026-11-26).
// Le serveur met son heure et son fuseau dans chaque réponse (middleware/heureServeur.js). Plus de 5 minutes
// d'écart, ou un autre fuseau que celui du Niger : connexion refusée, puis écran bloquant pendant la session.
// Sans réseau, rien à comparer : le serveur garde ses protections (opération « dans le futur » ou de plus de 7 jours).
import { reactive } from 'vue';

import { quandHeureServeur, type HeureServeur } from './http';

export const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;

export const horloge = reactive({ fausse: false, message: '' });

const deuxChiffres = (n: number) => String(n).padStart(2, '0');

// « 26/11 10:47 » ; décalage en minutes avec UTC (fuseau du serveur), sinon heure locale de la tablette
function jourHeure(ms: number, decalageMinutes?: number): string {
  if (decalageMinutes === undefined) {
    const d = new Date(ms);
    return `${deuxChiffres(d.getDate())}/${deuxChiffres(d.getMonth() + 1)} ${deuxChiffres(d.getHours())}:${deuxChiffres(d.getMinutes())}`;
  }
  const d = new Date(ms + decalageMinutes * 60000);
  return `${deuxChiffres(d.getUTCDate())}/${deuxChiffres(d.getUTCMonth() + 1)} ${deuxChiffres(d.getUTCHours())}:${deuxChiffres(d.getUTCMinutes())}`;
}

const nomFuseau = (minutes: number) => {
  const signe = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `UTC${signe}${Math.floor(abs / 60)}${abs % 60 ? `:${deuxChiffres(abs % 60)}` : ''}`;
};

// Message à montrer si l'horloge de la tablette est fausse, sinon null
export function controleHorloge(
  heureServeur: string | undefined,
  fuseauServeur: number | undefined,
  maintenant = new Date(),
): string | null {
  const serveur = Date.parse(String(heureServeur));
  if (Number.isNaN(serveur)) return null;
  const tablette = maintenant.getTime();
  if (Math.abs(tablette - serveur) > TOLERANCE_HORLOGE_MS) {
    return (
      `La date ou l'heure de la tablette est fausse (tablette : ${jourHeure(tablette)}, ` +
      `serveur : ${jourHeure(serveur, fuseauServeur)}). Réglez la date et l'heure dans les paramètres.`
    );
  }
  const fuseauTablette = -maintenant.getTimezoneOffset();
  if (fuseauServeur !== undefined && fuseauTablette !== fuseauServeur) {
    return (
      `Le fuseau horaire de la tablette (${nomFuseau(fuseauTablette)}) n'est pas celui du Niger ` +
      `(${nomFuseau(fuseauServeur)}). Réglez le fuseau dans les paramètres (Niamey, ou Afrique de l'Ouest).`
    );
  }
  return null;
}

export function noterHeureServeur(corps: HeureServeur, maintenant = new Date()): void {
  const message = controleHorloge(corps.heure_serveur, corps.fuseau_minutes, maintenant);
  horloge.fausse = Boolean(message);
  horloge.message = message || '';
}

// Chaque réponse du serveur revérifie l'horloge
quandHeureServeur((corps) => noterHeureServeur(corps));
