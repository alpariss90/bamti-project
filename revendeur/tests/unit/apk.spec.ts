// Garde-fous de l'APK de production de l'application revendeur (npm run apk) : .env.local refusé, https obligatoire, clé de signature,
// numéro de version augmenté à chaque APK
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  adresseServeur,
  problemes,
  versionSuivante,
} from "../../scripts/apk.mjs";

let racine: string;
const ecrire = (chemin: string, contenu: string) =>
  writeFileSync(join(racine, chemin), contenu);

beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), "bamti-apk-"));
  mkdirSync(join(racine, "src", "services"), { recursive: true });
  mkdirSync(join(racine, "android"), { recursive: true });
  ecrire(
    "src/services/http.ts",
    "//const API_BASE_URL = (x || '').trim() || 'http://localhost:3300';\n" +
      "const API_BASE_URL = (x || '').trim() || 'https://eau.bam-ti.com';\n"
  );
  ecrire(
    "android/keystore.properties",
    "storeFile=bamti-revendeur.jks\nstorePassword=x\nkeyAlias=bamti\nkeyPassword=x\n"
  );
  ecrire("android/bamti-revendeur.jks", "cle");
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

describe("APK de production", () => {
  test("tout est prêt (anciennes adresses de test en commentaire ignorées) : serveur de production en https", () => {
    expect(problemes(racine)).toEqual([]);
    expect(adresseServeur(racine)).toBe("https://eau.bam-ti.com");
  });

  test(".env.local présent (serveur du PC) : refusé", () => {
    ecrire(".env.local", "VITE_API_BASE_URL=http://192.168.1.178:3300\n");
    expect(problemes(racine).join(" ")).toContain(
      "Supprimez revendeur/.env.local"
    );
  });

  test("adresse en http : refusée", () => {
    ecrire(".env.production", 'VITE_API_BASE_URL="http://eau.bam-ti.com"\n');
    expect(adresseServeur(racine)).toBe("http://eau.bam-ti.com");
    expect(problemes(racine).join(" ")).toContain("doit être en https");
  });

  test("clé de signature absente ou fichier .jks introuvable : refusé", () => {
    rmSync(join(racine, "android", "bamti-revendeur.jks"));
    expect(problemes(racine).join(" ")).toContain(
      "Fichier de la clé introuvable"
    );
    rmSync(join(racine, "android", "keystore.properties"));
    expect(problemes(racine).join(" ")).toContain("Clé de signature absente");
  });

  test("numéro de version augmenté (sinon la tablette refuse la mise à jour)", () => {
    const v = versionSuivante(
      '        versionCode 4\n        versionName "1.0.4"\n'
    );
    expect(v).toMatchObject({ code: 5, nom: "1.0.5" });
    expect(v.gradle).toContain("versionCode 5");
    expect(v.gradle).toContain('versionName "1.0.5"');
    expect(() => versionSuivante("rien")).toThrow("versionCode introuvable");
  });
});
