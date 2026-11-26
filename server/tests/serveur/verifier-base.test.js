// Contrôle de la base avant un déploiement (scripts/verifierBase.js) : tout est en place sur bamti_test ;
// une table ou une colonne attendue par le code mais absente de la base est signalée. La base n'est pas modifiée.
const { DataTypes } = require('sequelize');
const { db, fermer } = require('../helpers/base');
const { verifierBase, modelesDuCode } = require('../../scripts/verifierBase');

afterAll(fermer);

test('bamti_test : toutes les tables et colonnes des modèles existent', async () => {
  expect(modelesDuCode().length).toBeGreaterThan(30);
  expect(await verifierBase()).toEqual({ tablesManquantes: [], colonnesManquantes: [] });
});

test('une colonne et une table absentes de la base sont signalées', async () => {
  // Faux modèles (jamais synchronisés) : une colonne en trop sur une vraie table, une table qui n'existe pas
  const colonneEnTrop = db.sequelize.define('FauxInventaire', {
    stock_compte: DataTypes.INTEGER,
    colonne_oubliee: DataTypes.INTEGER,
  }, { tableName: 'inventaires', timestamps: false });
  const tableAbsente = db.sequelize.define('FauxAbsent', { nom: DataTypes.STRING }, { tableName: 'table_jamais_creee', timestamps: false });

  const r = await verifierBase({ modeles: [colonneEnTrop, tableAbsente] });
  expect(r.tablesManquantes).toEqual(['table_jamais_creee']);
  expect(r.colonnesManquantes).toEqual([{ table: 'inventaires', colonne: 'colonne_oubliee' }]);
});
