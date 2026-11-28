// Types de scripts/apk.mjs (pour les tests unitaires)
export const RACINE: string;
export function adresseServeur(racine?: string): string;
export function problemes(racine?: string): string[];
export function versionSuivante(gradle: string): {
  code: number;
  nom: string;
  gradle: string;
};
