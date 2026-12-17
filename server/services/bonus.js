// Bonus offert aux clients qui achètent beaucoup (décisions du 2026-12-17, voir PROMPT_00.md) :
//   - à partir de 50 sachets, le bonus est OBLIGATOIRE (vide refusé, 0 accepté), jamais pré-rempli ;
//   - en dessous de 50 sachets, ou pour le client « Anonyme » : pas de bonus ;
//   - plafond : le bonus doit rester INFÉRIEUR au dixième de la quantité (100 sachets → 9 au plus) ;
//   - le client ne paie que la quantité achetée ; le bonus sort de l'usine en plus (bon = quantité + bonus).
// Règle commune aux ventes (F1), puis aux chargements de carte, tickets et tournées de commandes.
const { ID_CLIENT_ANONYME } = require('../config/constantes');

const SEUIL_BONUS = 50;

// Bonus le plus grand accepté pour une quantité (strictement moins du dixième)
const bonusMax = quantite => Math.max(Math.ceil(Number(quantite) / 10) - 1, 0);

// Le champ Bonus est-il proposé (et obligatoire) ?
const bonusPossible = (quantite, idClient) =>
  Number(quantite) >= SEUIL_BONUS && Number(idClient) !== ID_CLIENT_ANONYME;

// Lit le bonus saisi : { bonus } (nombre, 0 si pas de bonus) ou { erreur } (texte affiché à l'utilisateur)
function lireBonus({ quantite, bonus, id_client }) {
  const saisi = String(bonus ?? '').trim();
  const q = Number(quantite);

  if (!bonusPossible(q, id_client)) {
    if (saisi === '' || Number(saisi) === 0) return { bonus: 0 };
    return {
      erreur: Number(id_client) === ID_CLIENT_ANONYME
        ? 'Pas de bonus pour le client « Anonyme ».'
        : `Pas de bonus en dessous de ${SEUIL_BONUS} sachets.`,
    };
  }

  if (saisi === '') {
    return { erreur: `Saisissez le bonus (0 s’il n’y en a pas) : il est obligatoire à partir de ${SEUIL_BONUS} sachets.` };
  }
  const b = Number(saisi);
  if (!Number.isInteger(b) || b < 0) return { erreur: 'Le bonus doit être un nombre entier de sachets (0 ou plus).' };
  if (b > bonusMax(q)) {
    return { erreur: `Le bonus doit rester inférieur au dixième de la quantité (au plus ${bonusMax(q)} pour ${q} sachets).` };
  }
  return { bonus: b };
}

module.exports = { SEUIL_BONUS, bonusMax, bonusPossible, lireBonus };
