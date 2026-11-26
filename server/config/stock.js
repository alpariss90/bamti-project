// Stock d'eau réel (bons d'enlèvement) : interrupteur unique de la bascule.
//
//   bonsActifs: false → fonctionnement actuel : la vente fait sortir les sachets du stock (stock_sachet_sorties).
//   bonsActifs: true  → nouveau fonctionnement : la vente crée un bon d'enlèvement et ne touche plus au stock ;
//                       seul le retrait du bon à l'usine fait sortir des sachets (services/stockEau.js).
//
// Un seul réglage pour toutes les sources (ventes, commandes, réservations, tickets, revendeurs) :
// tout bascule ensemble, le jour de la mise en service (voir PROMPT_00.md § 5.8).
// Ne passer à true en production qu'après l'inventaire initial.
module.exports = {
  bonsActifs: true,

  // Liste des bons non soldés (/bons/index) : couleur de l'ancienneté d'un bon, en jours depuis sa création
  ancienneteOrange: 7,   // à partir de 7 jours : orange
  ancienneteRouge: 30,   // à partir de 30 jours : rouge (client à appeler)

  // Inventaire (/inventaires/index) : rappel en orange quand le dernier comptage date de plus de N jours
  rappelInventaireJours: 7,
};
