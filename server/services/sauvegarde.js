// Sauvegarde automatique de la base, jointe au rapport journalier (décision du 2026-12-17 : un seul mail par jour).
//
// - mysqldump de toute la base (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME du .env), compressé en .sql.gz
//   (zlib de Node : aucun module à installer ; s'ouvre avec 7-Zip ou WinRAR) ;
// - fichiers « auto_sauv_JJ_MM_AAAA_HH_MM.sql.gz » dans BACKUP_DIR (comme les sauvegardes faites à la main) ;
// - les sauvegardes automatiques de plus de SAUVEGARDE_GARDER_JOURS jours (30 par défaut) sont effacées du serveur
//   (elles restent dans la boîte mail) ; celles faites à la main ne sont jamais effacées ;
// - au-delà de TAILLE_MAX_PIECE_JOINTE, le fichier n'est pas joint (les boîtes mail refusent les gros fichiers).
// Interrupteur : SAUVEGARDE_ACTIF=true (en plus de RAPPORT_ACTIF=true pour l'envoi automatique).
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');

const PREFIXE_AUTO = 'auto_sauv_';
const EXTENSION = '.sql.gz';
const TAILLE_MAX_PIECE_JOINTE = 20 * 1024 * 1024; // 20 Mo

function actif() {
  return process.env.SAUVEGARDE_ACTIF === 'true';
}

function dossier() {
  return path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));
}

function joursAGarder() {
  const n = parseInt(process.env.SAUVEGARDE_GARDER_JOURS || '30', 10);
  return Number.isInteger(n) && n > 0 ? n : 30;
}

// Nom à l'heure de Niamey (le serveur peut être en UTC)
function nomFichier(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: process.env.RAPPORT_TIMEZONE || 'Africa/Niamey',
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date).map(x => [x.type, x.value])
  );
  return `${PREFIXE_AUTO}${p.day}_${p.month}_${p.year}_${p.hour}_${p.minute}${EXTENSION}`;
}

function tailleLisible(octets) {
  if (octets < 1024 * 1024) return `${Math.max(1, Math.round(octets / 1024))} Ko`;
  return `${(octets / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}

// Fait la sauvegarde compressée. Retourne { nom, chemin, taille }.
async function creerSauvegarde(date = new Date()) {
  const { DB_HOST = 'localhost', DB_PORT = '3306', DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_USER || !DB_NAME) throw new Error('Variables DB_USER / DB_NAME manquantes dans .env.');

  await fs.promises.mkdir(dossier(), { recursive: true });
  const nom = nomFichier(date);
  const chemin = path.join(dossier(), nom);

  // Arguments séparés (pas de shell) ; le mot de passe passe par MYSQL_PWD, pas par la ligne de commande
  const args = ['-h', String(DB_HOST).trim(), '-P', String(DB_PORT).trim(), '-u', String(DB_USER).trim(),
    '--single-transaction', '--routines', '--triggers', String(DB_NAME).trim()];
  const commande = process.env.SAUVEGARDE_MYSQLDUMP || 'mysqldump';
  const dump = spawn(commande, args, { env: { ...process.env, MYSQL_PWD: DB_PASSWORD || '' } });

  let erreurs = '';
  dump.stderr.on('data', d => { erreurs += d.toString(); });
  const fin = new Promise((resolve, reject) => {
    dump.on('error', err => reject(new Error(`mysqldump introuvable ou impossible à lancer (${err.message}).`)));
    dump.on('close', code => (code === 0
      ? resolve()
      : reject(new Error(`mysqldump a échoué (code ${code}) : ${erreurs.trim().slice(0, 300)}`))));
  });

  try {
    await Promise.all([pipeline(dump.stdout, zlib.createGzip({ level: 9 }), fs.createWriteStream(chemin)), fin]);
  } catch (err) {
    await fs.promises.unlink(chemin).catch(() => undefined);
    throw err;
  }
  const { size } = await fs.promises.stat(chemin);
  return { nom, chemin, taille: size };
}

// Efface les sauvegardes automatiques plus vieilles que SAUVEGARDE_GARDER_JOURS. Retourne les noms effacés.
async function nettoyerAnciennes(maintenant = Date.now()) {
  const limite = maintenant - joursAGarder() * 24 * 60 * 60 * 1000;
  let fichiers;
  try {
    fichiers = await fs.promises.readdir(dossier());
  } catch {
    return [];
  }
  const effaces = [];
  for (const f of fichiers) {
    if (!f.startsWith(PREFIXE_AUTO) || !f.endsWith(EXTENSION)) continue;
    const chemin = path.join(dossier(), f);
    const { mtimeMs } = await fs.promises.stat(chemin);
    if (mtimeMs < limite) {
      await fs.promises.unlink(chemin);
      effaces.push(f);
    }
  }
  return effaces;
}

// Prépare la sauvegarde à joindre au rapport journalier. Ne lève jamais d'erreur : le rapport part quand même.
// Retourne { pieceJointe | null, info (texte du mail), journal (colonnes de rapports_envoyes) }.
async function preparerPourRapport() {
  try {
    const s = await creerSauvegarde();
    await nettoyerAnciennes().catch(err => console.error('[Sauvegarde] Nettoyage :', err));
    if (s.taille > TAILLE_MAX_PIECE_JOINTE) {
      return {
        pieceJointe: null,
        info: `Sauvegarde de la base faite (${s.nom}, ${tailleLisible(s.taille)}) mais <strong>trop grosse pour être jointe</strong> : à récupérer sur le serveur (page « Sauvegardes »).`,
        journal: { sauvegarde_fichier: s.nom, sauvegarde_taille: s.taille, sauvegarde_erreur: 'Trop grosse pour être jointe au mail' },
      };
    }
    return {
      pieceJointe: { filename: s.nom, path: s.chemin, contentType: 'application/gzip' },
      info: `Sauvegarde complète de la base jointe : <strong>${s.nom}</strong> (${tailleLisible(s.taille)}, s'ouvre avec 7-Zip ou WinRAR).`,
      journal: { sauvegarde_fichier: s.nom, sauvegarde_taille: s.taille, sauvegarde_erreur: null },
    };
  } catch (err) {
    console.error('[Sauvegarde] Échec :', err);
    const message = String(err.message || err).slice(0, 500);
    return {
      pieceJointe: null,
      info: `<strong style="color:#c00">Attention : la sauvegarde de la base a échoué</strong> (${message}).`,
      journal: { sauvegarde_fichier: null, sauvegarde_taille: null, sauvegarde_erreur: message },
    };
  }
}

module.exports = {
  PREFIXE_AUTO,
  EXTENSION,
  TAILLE_MAX_PIECE_JOINTE,
  actif,
  dossier,
  nomFichier,
  tailleLisible,
  creerSauvegarde,
  nettoyerAnciennes,
  preparerPourRapport,
};
