// Contrôle de la base avant un déploiement : chaque table et chaque colonne attendue par le code (les modèles)
// existe-t-elle dans la base ? Et pour les listes de valeurs (ENUM, ex. users.profil), chaque valeur prévue par le
// code est-elle acceptée par la base ? Liste ce qui manque (un SQL de commandes.txt oublié).
// Pourquoi les valeurs : en MySQL non strict, une valeur absente de l'ENUM est enregistrée VIDE, sans erreur
// (cas du profil « usine » le 2026-11-26 : comptes créés sans profil).
//
// Utilisation, depuis server/ :
//   node scripts/verifierBase.js          → base de .env (ex. bamti_gestion, ou la production)
//   NODE_ENV=test node scripts/verifierBase.js   → bamti_test
// Code de sortie : 0 si tout est en place, 1 s'il manque quelque chose (ou en cas d'erreur).
// Affiche aussi l'heure du serveur (Étape 2 F10) : les tablettes « BAMTI Usine » sont comparées à elle (5 min).
const db = require('../models');
const { timezone } = require('../services/rapport/periode');
const { decalageMinutes } = require('../middleware/heureServeur');

const { sequelize } = db;

// Modèles Sequelize exportés par models/index.js
function modelesDuCode() {
  return Object.values(db).filter(m => m && typeof m.getTableName === 'function' && m.rawAttributes);
}

// Valeurs d'un type MySQL « enum('a','b','l''eau') » → ['a', 'b', "l'eau"] ; null si ce n'est pas un ENUM
function valeursEnum(typeColonne) {
  const t = String(typeColonne || '');
  if (!/^enum\(/i.test(t)) return null;
  return [...t.matchAll(/'((?:[^']|'')*)'/g)].map(m => m[1].replace(/''/g, "'"));
}

// Compare les modèles à la base connectée. Retourne
// { tablesManquantes: [...], colonnesManquantes: [{ table, colonne }], valeursManquantes: [{ table, colonne, valeurs }] }
async function verifierBase({ modeles = modelesDuCode() } = {}) {
  const colonnes = await sequelize.query(
    'SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, COLUMN_TYPE AS column_type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
    { type: sequelize.QueryTypes.SELECT }
  );
  const parTable = new Map(); // table → Map(colonne → type MySQL)
  for (const c of colonnes) {
    const t = String(c.table_name).toLowerCase();
    if (!parTable.has(t)) parTable.set(t, new Map());
    parTable.get(t).set(String(c.column_name).toLowerCase(), c.column_type);
  }

  const tablesManquantes = [];
  const colonnesManquantes = [];
  const valeursManquantes = [];
  for (const modele of modeles) {
    const nomTable = modele.getTableName();
    const table = String(typeof nomTable === 'object' ? nomTable.tableName : nomTable);
    const existantes = parTable.get(table.toLowerCase());
    if (!existantes) {
      tablesManquantes.push(table);
      continue;
    }
    for (const attribut of Object.values(modele.rawAttributes)) {
      if (attribut.type && attribut.type.key === 'VIRTUAL') continue;
      const colonne = attribut.field || attribut.fieldName;
      const cle = String(colonne).toLowerCase();
      if (!existantes.has(cle)) {
        colonnesManquantes.push({ table, colonne });
        continue;
      }
      // Liste de valeurs : chaque valeur du code doit être acceptée par la base
      if (attribut.type && attribut.type.key === 'ENUM') {
        const enBase = valeursEnum(existantes.get(cle));
        const duCode = attribut.values || attribut.type.values || [];
        if (enBase) {
          const absentes = duCode.filter(v => !enBase.includes(v));
          if (absentes.length) valeursManquantes.push({ table, colonne, valeurs: absentes });
        }
      }
    }
  }
  return { tablesManquantes: [...new Set(tablesManquantes)].sort(), colonnesManquantes, valeursManquantes };
}

// Mode strict de MySQL : sans lui, une valeur refusée devient vide (ou tronquée) sans erreur
async function modeStrict() {
  const [{ mode }] = await sequelize.query('SELECT @@SESSION.sql_mode AS mode', { type: sequelize.QueryTypes.SELECT });
  return /STRICT_(TRANS|ALL)_TABLES/i.test(String(mode || ''));
}

// Heure du serveur, à comparer avec une montre (les tablettes « BAMTI Usine » sont refusées à plus de 5 minutes
// d'écart), et avertissements : horloge de MySQL différente de celle de Node, fuseau de MySQL différent du fuseau
// du rapport (RAPPORT_TIMEZONE). Retourne { texte, avertissements }.
function nomFuseau(minutes) {
  const abs = Math.abs(minutes);
  return `UTC${minutes < 0 ? '-' : '+'}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
}

function heureDuServeur({ maintenant = new Date(), fuseau = timezone(), heureMysql = null, fuseauMysqlMinutes = null } = {}) {
  const decalage = decalageMinutes(fuseau, maintenant);
  const texte = `Heure du serveur : ${maintenant.toLocaleString('fr-FR', { timeZone: fuseau, dateStyle: 'short', timeStyle: 'short' })}`
    + ` (${fuseau}, ${nomFuseau(decalage)}). Comparez avec votre montre : les tablettes « BAMTI Usine »`
    + ' sont refusées à plus de 5 minutes d’écart.';
  const avertissements = [];
  if (heureMysql && Math.abs(new Date(heureMysql).getTime() - maintenant.getTime()) > 60000) {
    avertissements.push('L’horloge de MySQL et celle du serveur Node diffèrent de plus d’une minute : réglez l’heure des deux machines (NTP).');
  }
  if (fuseauMysqlMinutes !== null && fuseauMysqlMinutes !== decalage) {
    avertissements.push(`MySQL est réglé sur ${nomFuseau(fuseauMysqlMinutes)} mais le rapport sur ${fuseau} (${nomFuseau(decalage)}) : vérifiez config/db.js et RAPPORT_TIMEZONE.`);
  }
  return { texte, avertissements };
}

// Heure UTC de MySQL et fuseau de la session (minutes)
async function horlogeMysql() {
  // En texte : Sequelize décalerait une date selon son propre fuseau (config/db.js)
  const [r] = await sequelize.query(
    "SELECT DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ') AS utc, TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW()) AS decalage",
    { type: sequelize.QueryTypes.SELECT }
  );
  return { heureMysql: r.utc, fuseauMysqlMinutes: Number(r.decalage) };
}

module.exports = { verifierBase, modelesDuCode, valeursEnum, modeStrict, heureDuServeur, horlogeMysql };

// Lancé directement : affiche le résultat
if (require.main === module) {
  (async () => {
    try {
      const [{ base }] = await sequelize.query('SELECT DATABASE() AS base', { type: sequelize.QueryTypes.SELECT });
      const { tablesManquantes, colonnesManquantes, valeursManquantes } = await verifierBase();
      console.log(`\nContrôle de la base « ${base} » (${modelesDuCode().length} modèles)\n`);
      const horloge = heureDuServeur(await horlogeMysql().catch(() => ({})));
      console.log(`${horloge.texte}\n`);
      for (const a of horloge.avertissements) console.log(`Attention : ${a}\n`);
      if (!(await modeStrict())) {
        console.log('Attention : MySQL n’est pas en mode strict. Une valeur refusée par la base y est enregistrée vide,');
        console.log('sans message d’erreur. Toute « valeur refusée » signalée doit être corrigée avant la moindre saisie.\n');
      }
      if (!tablesManquantes.length && !colonnesManquantes.length && !valeursManquantes.length) {
        console.log('Tout est en place : toutes les tables, colonnes et valeurs attendues par le code existent.\n');
        process.exitCode = 0;
      } else {
        if (tablesManquantes.length) console.log(`Tables manquantes (${tablesManquantes.length}) :\n${tablesManquantes.map(t => `  - ${t}`).join('\n')}\n`);
        if (colonnesManquantes.length) console.log(`Colonnes manquantes (${colonnesManquantes.length}) :\n${colonnesManquantes.map(c => `  - ${c.table}.${c.colonne}`).join('\n')}\n`);
        if (valeursManquantes.length) {
          console.log(`Valeurs refusées par la base (${valeursManquantes.length} colonne(s)) :\n${valeursManquantes.map(v => `  - ${v.table}.${v.colonne} : ${v.valeurs.join(', ')}`).join('\n')}\n`);
        }
        console.log('→ Exécutez les sections SQL correspondantes de commandes.txt AVANT de redémarrer l’application.\n');
        process.exitCode = 1;
      }
    } catch (err) {
      console.error('Erreur pendant le contrôle de la base :', err.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}
