// Contrôle de la date, de l'heure et du fuseau du téléphone du revendeur (2026-12-12, même règle que « BAMTI Usine »).
// Le serveur met son heure et son fuseau dans chaque réponse (middleware/heureServeur.js, monté sur /api/mobile). Plus de 5 minutes
// d'écart, ou un autre fuseau que celui du Niger : connexion en ligne refusée, puis écran bloquant pendant la session.
// Sans réseau (connexion hors ligne), rien à comparer : le serveur refuse les ventes et versements datés dans le futur.
import { reactive } from 'vue';

import { quandHeureServeur, type HeureServeur } from './http';

export const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;

export const horloge = reactive({ fausse: false, message: '' });

const deuxChiffres = (n: number) => String(n).padStart(2, '0');

// « 26/11 10:47 » ; décalage en minutes avec UTC (fuseau du serveur), sinon heure locale du téléphone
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

// Message à montrer si l'horloge du téléphone est fausse, sinon null
export function controleHorloge(
  heureServeur: string | undefined,
  fuseauServeur: number | undefined,
  maintenant = new Date(),
): string | null {
  const serveur = Date.parse(String(heureServeur));
  if (Number.isNaN(serveur)) return null;
  const telephone = maintenant.getTime();
  if (Math.abs(telephone - serveur) > TOLERANCE_HORLOGE_MS) {
    return (
      `La date ou l'heure du téléphone est fausse (téléphone : ${jourHeure(telephone)}, ` +
      `serveur : ${jourHeure(serveur, fuseauServeur)}). Réglez la date et l'heure dans les paramètres.`
    );
  }
  const fuseauTelephone = -maintenant.getTimezoneOffset();
  if (fuseauServeur !== undefined && fuseauTelephone !== fuseauServeur) {
    return (
      `Le fuseau horaire du téléphone (${nomFuseau(fuseauTelephone)}) n'est pas celui du Niger ` +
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
