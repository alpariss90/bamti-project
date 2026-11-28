// Le jour de la bascule du stock (Étape 3, fonctionnalité 4) : crée un bon d'enlèvement pour chaque réservation NON
// LIVRÉE qui n'en a pas (créée avant la bascule) et dont la vente existe toujours (une vente annulée = remboursée,
// plus rien à livrer). Remplace le traitement à la main du RAPPEL (PROMPT_00.md § 5.8) : ces réservations partent
// sur les feuilles de tournée comme les nouvelles, et aucune ne sort sans scan. Relancer ne crée rien de plus.
//
// Utilisation, depuis server/ (APRÈS avoir mis bonsActifs: true dans config/stock.js) :
//   node scripts/bonsReservationsNonLivrees.js
const db = require('../models');
const stockEau = require('../services/stockEau');

const { Reservation, Vente, BonEnlevement } = db;

async function creerBonsManquants({ id_user = null } = {}) {
  const reservations = await Reservation.findAll({ where: { is_livre: false }, order: [['id', 'ASC']] });
  let crees = 0;
  for (const r of reservations) {
    await db.sequelize.transaction(async t => {
      const deja = await BonEnlevement.findOne({ where: { origine_type: 'reservation', origine_id: r.id }, transaction: t });
      if (deja) return;
      if (r.id_vente && !(await Vente.findByPk(r.id_vente, { transaction: t }))) return; // vente annulée
      // Même bon qu'une réservation créée après la bascule (controllers/reservationController.js)
      await stockEau.creerBon({
        origine_type: 'reservation',
        origine_id: r.id,
        id_client: 1,
        beneficiaire: String(r.nom_prenom || '').trim(),
        quantite: r.qte,
        id_user: id_user || r.user || null,
      }, t);
      crees++;
    });
  }
  return crees;
}

module.exports = { creerBonsManquants };

if (require.main === module) {
  (async () => {
    try {
      const crees = await creerBonsManquants();
      console.log(crees
        ? `${crees} bon(s) d'enlèvement créé(s) pour les réservations non livrées.`
        : 'Aucune réservation non livrée sans bon : rien à faire.');
      process.exitCode = 0;
    } catch (err) {
      console.error('Erreur :', err.message);
      process.exitCode = 1;
    } finally {
      await db.sequelize.close();
    }
  })();
}
