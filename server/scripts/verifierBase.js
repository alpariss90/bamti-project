// Contrôle de la base avant un déploiement : chaque table et chaque colonne attendue par le code (les modèles)
// existe-t-elle dans la base ? Liste ce qui manque (un SQL de commandes.txt oublié).
//
// Utilisation, depuis server/ :
//   node scripts/verifierBase.js          → base de .env (ex. bamti_gestion, ou la production)
//   NODE_ENV=test node scripts/verifierBase.js   → bamti_test
// Code de sortie : 0 si tout est en place, 1 s'il manque quelque chose (ou en cas d'erreur).
const db = require('../models');

const { sequelize } = db;

// Modèles Sequelize exportés par models/index.js
function modelesDuCode() {
  return Object.values(db).filter(m => m && typeof m.getTableName === 'function' && m.rawAttributes);
}

// Compare les modèles à la base connectée. Retourne { tablesManquantes: [...], colonnesManquantes: [{ table, colonne }] }
async function verifierBase({ modeles = modelesDuCode() } = {}) {
  const colonnes = await sequelize.query(
    'SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
    { type: sequelize.QueryTypes.SELECT }
  );
  const parTable = new Map();
  for (const c of colonnes) {
    const t = String(c.table_name).toLowerCase();
    if (!parTable.has(t)) parTable.set(t, new Set());
    parTable.get(t).add(String(c.column_name).toLowerCase());
  }

  const tablesManquantes = [];
  const colonnesManquantes = [];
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
      if (!existantes.has(String(colonne).toLowerCase())) colonnesManquantes.push({ table, colonne });
    }
  }
  return { tablesManquantes: [...new Set(tablesManquantes)].sort(), colonnesManquantes };
}

module.exports = { verifierBase, modelesDuCode };

// Lancé directement : affiche le résultat
if (require.main === module) {
  (async () => {
    try {
      const [{ base }] = await sequelize.query('SELECT DATABASE() AS base', { type: sequelize.QueryTypes.SELECT });
      const { tablesManquantes, colonnesManquantes } = await verifierBase();
      console.log(`\nContrôle de la base « ${base} » (${modelesDuCode().length} modèles)\n`);
      if (!tablesManquantes.length && !colonnesManquantes.length) {
        console.log('Tout est en place : toutes les tables et colonnes attendues par le code existent.\n');
        process.exitCode = 0;
      } else {
        if (tablesManquantes.length) console.log(`Tables manquantes (${tablesManquantes.length}) :\n${tablesManquantes.map(t => `  - ${t}`).join('\n')}\n`);
        if (colonnesManquantes.length) console.log(`Colonnes manquantes (${colonnesManquantes.length}) :\n${colonnesManquantes.map(c => `  - ${c.table}.${c.colonne}`).join('\n')}\n`);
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
