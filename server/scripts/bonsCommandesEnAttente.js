// Le jour de la bascule du stock (Étape 3, fonctionnalité 2) : crée un bon d'enlèvement pour chaque commande
// « en attente » qui n'en a pas (créée avant la bascule). Ainsi, aucune commande ne sort sans scan : elles partent
// sur les feuilles de tournée comme les nouvelles. Relancer le script ne crée rien de plus.
//
// Utilisation, depuis server/ (APRÈS avoir mis bonsActifs: true dans config/stock.js) :
//   node scripts/bonsCommandesEnAttente.js
const db = require('../models');
const { creerBonsManquants } = require('../services/commandesBons');

if (require.main === module) {
  (async () => {
    try {
      const crees = await creerBonsManquants();
      console.log(crees
        ? `${crees} bon(s) d'enlèvement créé(s) pour les commandes en attente.`
        : 'Aucune commande en attente sans bon : rien à faire.');
      process.exitCode = 0;
    } catch (err) {
      console.error('Erreur :', err.message);
      process.exitCode = 1;
    } finally {
      await db.sequelize.close();
    }
  })();
}
