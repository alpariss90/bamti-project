// Numéro d'un bon (10 chiffres, contenu du QR). Mêmes règles que le serveur (services/stockEau.js).

// Clavier AZERTY sans Maj : les chiffres arrivent en « &é"'(-è_çà »
const AZERTY_VERS_CHIFFRE: Record<string, string> = {
  '&': '1',
  é: '2',
  '"': '3',
  "'": '4',
  '(': '5',
  '-': '6',
  è: '7',
  _: '8',
  ç: '9',
  à: '0',
};

// Saisie ou lecture → chiffres seuls. La conversion AZERTY ne s'applique que s'il n'y a aucun chiffre :
// « 48210 93756 » ou « 48210-93756 » gardent leurs chiffres et perdent seulement les séparateurs.
export function normaliserCode(valeur: unknown): string {
  const s = String(valeur ?? '').trim();
  if (/\d/.test(s)) return s.replace(/\D/g, '');
  return s
    .split('')
    .map((c) => AZERTY_VERS_CHIFFRE[c] ?? '')
    .join('');
}

export const codeValide = (code: string): boolean => /^\d{10}$/.test(code);

// Affichage : « 48210 93756 »
export const formaterCode = (code: string): string => `${code.slice(0, 5)} ${code.slice(5)}`;

// Contenu d'un QR lu → numéro du bon, ou null si ce n'est pas un bon BAMTI
export function codeDepuisQR(contenu: string): string | null {
  const code = normaliserCode(contenu);
  return codeValide(code) ? code : null;
}
