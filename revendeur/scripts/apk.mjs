// Fabrication de l'APK de production de l'application revendeur « BAM.TI REVENDEUR » : npm run apk
// (même outil que usine/scripts/apk.mjs, demande de l'utilisateur du 2026-11-26)
// Garde-fous avant de fabriquer :
//   - REFUSE si revendeur/.env.local (ou .env.production.local) existe : il est prioritaire et pointerait vers un PC local ;
//   - l'adresse du serveur doit être en https (le http simple est refusé dans l'APK de production) ;
//   - la clé de signature doit être prête (android/keystore.properties + fichier .jks) ;
// puis augmente le numéro de version (sinon la tablette refuse la mise à jour), fabrique et signe l'APK.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Fichier du script (absent quand il est importé par les tests unitaires dans le navigateur simulé)
const ICI = import.meta.url.startsWith("file:")
  ? fileURLToPath(import.meta.url)
  : "";
export const RACINE = ICI ? resolve(dirname(ICI), "..") : process.cwd();
const GRADLE = (racine) => join(racine, "android", "app", "build.gradle");

// VITE_API_BASE_URL d'un fichier .env (sinon null)
function adresseDans(fichier) {
  if (!existsSync(fichier)) return null;
  const ligne = readFileSync(fichier, "utf8")
    .split(/\r?\n/)
    .find((l) => /^\s*VITE_API_BASE_URL\s*=/.test(l));
  return ligne
    ? ligne
        .split("=")
        .slice(1)
        .join("=")
        .trim()
        .replace(/^["']|["']$/g, "") || null
    : null;
}

// Adresse du serveur que l'APK utilisera : .env.production, puis .env, sinon la valeur par défaut du code
export function adresseServeur(racine = RACINE) {
  for (const f of [".env.production", ".env"]) {
    const a = adresseDans(join(racine, f));
    if (a) return a;
  }
  // Lignes en commentaire ignorées (ex. anciennes adresses de test « // … || 'http://localhost:3300' »)
  const http = readFileSync(join(racine, "src", "services", "http.ts"), "utf8")
    .split(/\r?\n/)
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  const m = http.match(/\|\|\s*'(https?:\/\/[^']+)'/);
  return m ? m[1] : "";
}

// Liste des problèmes qui empêchent de fabriquer l'APK de production (vide = prêt)
export function problemes(racine = RACINE) {
  const liste = [];
  for (const f of [".env.local", ".env.production.local"]) {
    if (existsSync(join(racine, f))) {
      liste.push(
        `Supprimez revendeur/${f} : il pointe vers le serveur des essais (PC local) et serait prioritaire.`
      );
    }
  }
  const adresse = adresseServeur(racine);
  if (!/^https:\/\//.test(adresse)) {
    liste.push(
      `L'adresse du serveur doit être en https (actuellement : « ${
        adresse || "aucune"
      } »).`
    );
  }
  const proprietes = join(racine, "android", "keystore.properties");
  if (!existsSync(proprietes)) {
    liste.push(
      "Clé de signature absente : créez android/keystore.properties (voir « Signature de l’APK » dans server/commandes.txt)."
    );
  } else {
    const storeFile = readFileSync(proprietes, "utf8").match(
      /^\s*storeFile\s*=\s*(.+)$/m
    );
    if (!storeFile)
      liste.push("android/keystore.properties : la ligne storeFile=… manque.");
    else if (!existsSync(join(racine, "android", storeFile[1].trim()))) {
      liste.push(
        `Fichier de la clé introuvable : android/${storeFile[1].trim()}.`
      );
    }
  }
  return liste;
}

// build.gradle avec la version suivante : versionCode N → N+1, versionName "1.0.N+1"
export function versionSuivante(gradle) {
  const m = gradle.match(/versionCode\s+(\d+)/);
  if (!m)
    throw new Error("versionCode introuvable dans android/app/build.gradle");
  const code = Number(m[1]) + 1;
  return {
    code,
    nom: `1.0.${code}`,
    gradle: gradle
      .replace(/versionCode\s+\d+/, `versionCode ${code}`)
      .replace(/versionName\s+"[^"]*"/, `versionName "1.0.${code}"`),
  };
}

function lancer(commande, dossier) {
  console.log(`\n> ${commande}`);
  const r = spawnSync(commande, {
    cwd: dossier,
    shell: true,
    stdio: "inherit",
    env: { ...process.env, BAMTI_PRODUCTION: "1" },
  });
  if (r.status !== 0) {
    console.error(`\nÉchec de : ${commande}`);
    process.exit(r.status || 1);
  }
}

function principal() {
  console.log("APK de production « BAM.TI REVENDEUR »\n");
  const liste = problemes();
  if (liste.length) {
    console.error("Impossible de fabriquer l’APK de production :");
    for (const p of liste) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Serveur utilisé : ${adresseServeur()}`);

  const v = versionSuivante(readFileSync(GRADLE(RACINE), "utf8"));
  writeFileSync(GRADLE(RACINE), v.gradle);
  console.log(`Version : ${v.nom} (versionCode ${v.code})`);

  lancer("npm run build", RACINE);
  lancer("npx cap sync android", RACINE);
  lancer(
    process.platform === "win32"
      ? ".\\gradlew.bat assembleRelease"
      : "./gradlew assembleRelease",
    join(RACINE, "android")
  );

  console.log(
    "\nAPK prête : revendeur/android/app/build/outputs/apk/release/app-release.apk"
  );
  console.log(
    `Version ${v.nom} — pensez à committer android/app/build.gradle (numéro de version).`
  );
}

if (ICI && process.argv[1] && resolve(process.argv[1]) === ICI) principal();
