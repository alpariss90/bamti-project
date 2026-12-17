// Le jour de la bascule du stock (Étape 3, fonctionnalité 8) : crée un bon d'enlèvement pour chaque ticket « NON
// LIVRE » qui n'en a pas (créé avant la bascule) : la caissière pourra le remettre, l'usine le scanner. Relancer ne
// crée rien de plus. (Les tickets déjà « LIVRE » sans vente gardent leur vente sans sortie de stock : leurs sachets
// sont partis avant l'inventaire initial.)
//
// Utilisation, depuis server/ (APRÈS avoir mis bonsActifs: true dans config/stock.js) :
//   node scripts/bonsTicketsNonLivres.js
const db = require('../models');
const { creerBonsManquants } = require('../services/ticketsBons');

if (require.main === module) {
  (async () => {
    try {
      const crees = await creerBonsManquants();
      console.log(crees
        ? `${crees} bon(s) d'enlèvement créé(s) pour les tickets non livrés.`
        : 'Aucun ticket non livré sans bon : rien à faire.');
      process.exitCode = 0;
    } catch (err) {
      console.error('Erreur :', err.message);
      process.exitCode = 1;
    } finally {
      await db.sequelize.close();
    }
  })();
}
