// Le jour de la bascule du stock (Étape 3, fonctionnalité 9) : UNE seule commande qui donne un bon d'enlèvement à
// tout ce qui a été créé avant la bascule et n'est pas encore sorti :
//   - commandes « en attente »            (scripts/bonsCommandesEnAttente.js)
//   - réservations non livrées            (scripts/bonsReservationsNonLivrees.js)
//   - tickets « NON LIVRE »               (scripts/bonsTicketsNonLivres.js)
// Refuse de tourner si les bons ne sont pas activés (config/stock.js, bonsActifs: true). Relancer ne crée rien de
// plus. Les trois scripts restent utilisables séparément.
//
// Utilisation, depuis server/ (APRÈS l'inventaire initial et bonsActifs: true) :
//   node scripts/bascule.js
const db = require('../models');
const STOCK = require('../config/stock');
const commandes = require('../services/commandesBons');
const reservations = require('./bonsReservationsNonLivrees');
const tickets = require('../services/ticketsBons');

class ErreurBascule extends Error {}

async function basculer({ id_user = null } = {}) {
  if (!STOCK.bonsActifs) {
    throw new ErreurBascule('Les bons ne sont pas activés : mettez bonsActifs: true dans server/config/stock.js (après l’inventaire initial), puis relancez.');
  }
  return {
    commandes: await commandes.creerBonsManquants({ id_user }),
    reservations: await reservations.creerBonsManquants({ id_user }),
    tickets: await tickets.creerBonsManquants({ id_user }),
  };
}

const compteRendu = r =>
  `Bons créés : ${r.commandes} commande(s) en attente, ${r.reservations} réservation(s) non livrée(s), ${r.tickets} ticket(s) non livré(s).`
  + (r.commandes + r.reservations + r.tickets === 0 ? ' Rien à faire (déjà fait, ou rien en cours).' : '');

module.exports = { basculer, compteRendu, ErreurBascule };

if (require.main === module) {
  (async () => {
    try {
      console.log(compteRendu(await basculer()));
      process.exitCode = 0;
    } catch (err) {
      console.error(err instanceof ErreurBascule ? err.message : `Erreur : ${err.message}`);
      process.exitCode = 1;
    } finally {
      await db.sequelize.close();
    }
  })();
}
