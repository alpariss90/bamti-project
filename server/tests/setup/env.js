// Chargé avant chaque fichier de test : config/db.js passe alors sur la base bamti_test.
process.env.NODE_ENV = 'test';
process.env.RAPPORT_ACTIF = 'false'; // jamais d'envoi de mail pendant les tests

// Stock réel : les tests partent toujours de l'ancien fonctionnement (sortie de stock à la vente),
// quelle que soit la valeur mise dans config/stock.js pour des essais à la main.
// Les tests du stock réel passent eux-mêmes bonsActifs à true (voir ventes.test.js).
require('../../config/stock').bonsActifs = false;
