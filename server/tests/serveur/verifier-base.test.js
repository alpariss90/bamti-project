// Contrôle de la base avant un déploiement (scripts/verifierBase.js) : tout est en place sur bamti_test ;
// une table, une colonne ou une valeur de liste (ENUM) attendue par le code mais absente de la base est signalée.
// La base n'est pas modifiée.
const { DataTypes } = require('sequelize');
const { db, fermer } = require('../helpers/base');
const { verifierBase, modelesDuCode, valeursEnum, heureDuServeur, horlogeMysql } = require('../../scripts/verifierBase');

afterAll(fermer);

test('bamti_test : toutes les tables, colonnes et valeurs des modèles existent', async () => {
  expect(modelesDuCode().length).toBeGreaterThan(30);
  expect(await verifierBase()).toEqual({ tablesManquantes: [], colonnesManquantes: [], valeursManquantes: [] });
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
  expect(r.valeursManquantes).toEqual([]);
});

test('une valeur de liste prévue par le code mais refusée par la base est signalée (cas du profil « usine »)', async () => {
  // Faux modèle sur la vraie table users : un profil que la base ne connaît pas
  const fauxUser = db.sequelize.define('FauxUser', {
    profil: DataTypes.ENUM('admin', 'usine', 'profil_inconnu'),
  }, { tableName: 'users', timestamps: false });

  const r = await verifierBase({ modeles: [fauxUser] });
  expect(r.colonnesManquantes).toEqual([]);
  expect(r.valeursManquantes).toEqual([{ table: 'users', colonne: 'profil', valeurs: ['profil_inconnu'] }]);
});

test('lecture des valeurs d\'un ENUM MySQL', () => {
  expect(valeursEnum("enum('admin','usine')")).toEqual(['admin', 'usine']);
  expect(valeursEnum("enum('l''eau','x')")).toEqual(["l'eau", 'x']);
  expect(valeursEnum('varchar(36)')).toBeNull();
});

test('heure du serveur à comparer avec une montre (tablettes BAMTI Usine) ; horloges et fuseaux cohérents', async () => {
  const maintenant = new Date('2026-11-26T09:47:00Z');
  const ok = heureDuServeur({ maintenant, fuseau: 'Africa/Niamey', heureMysql: '2026-11-26T09:47:20Z', fuseauMysqlMinutes: 60 });
  expect(ok.texte).toContain('26/11/2026 10:47');
  expect(ok.texte).toContain('Africa/Niamey, UTC+1');
  expect(ok.avertissements).toEqual([]);

  const ko = heureDuServeur({ maintenant, fuseau: 'Africa/Niamey', heureMysql: '2026-11-26T09:52:00Z', fuseauMysqlMinutes: 0 });
  expect(ko.avertissements.join(' ')).toContain('horloge de MySQL');
  expect(ko.avertissements.join(' ')).toContain('MySQL est réglé sur UTC+0');

  // La vraie base locale : MySQL et Node à la même heure, même fuseau
  expect(heureDuServeur(await horlogeMysql()).avertissements).toEqual([]);
});
