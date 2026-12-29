// Clients qui doivent encore de l'argent à l'entreprise (décisions du 2026-12-28, crédit bloqué pour les redevables, F1).
// L'application revendeur refuse une vente « Echelonner » ou « Pas payé » à ces clients. Le téléphone ne reçoit que
// leurs NUMÉROS (jamais les montants : information confidentielle du client).
//
// Un client est redevable dès qu'il lui reste au moins 1 F à payer sur une vente, d'où qu'elle vienne :
//   - ventes officielles (caisse, commandes, tickets, sorties chauffeur, revendeurs déjà validés) : reste calculé comme
//     la page web « Redevables » (quantité × prix − paiements ; une vente « total » ne doit rien), moins les versements
//     reçus par un revendeur et pas encore validés (paiements_tmp d'une vente déjà validée) ;
//   - ventes des revendeurs pas encore validées (ventes_tmp) : montant − versements reçus ; client du téléphone relié
//     au client officiel s'il a déjà été validé (client_client_tmp), sinon son numéro provisoire (> 10000).
// Le client « Anonyme » n'est jamais dans la liste : l'application lui refuse tout crédit.
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { ID_CLIENT_ANONYME } = require('../config/constantes');

// Moins de 1 F de reste = payé (arrondis des prix décimaux)
const RESTE_MINIMUM = 1;

const SQL = `
  SELECT DISTINCT x.id_client FROM (
    SELECT v.id_client
    FROM ventes v
    LEFT JOIN (SELECT id_vente, SUM(montant) AS s FROM paiements GROUP BY id_vente) p ON p.id_vente = v.id
    LEFT JOIN (
      SELECT vt.id_vente_officielle AS id_vente, SUM(pt.montant) AS s
      FROM paiements_tmp pt JOIN ventes_tmp vt ON vt.id = pt.id_vente
      WHERE pt.is_sync = 0 AND vt.id_vente_officielle IS NOT NULL
      GROUP BY vt.id_vente_officielle
    ) pa ON pa.id_vente = v.id
    WHERE v.type_paiement <> 'total'
      AND v.quantite * v.prix_unitaire - COALESCE(p.s, 0) - COALESCE(pa.s, 0) >= :minimum
    UNION
    SELECT COALESCE(cct.id_client, vt.id_client) AS id_client
    FROM ventes_tmp vt
    LEFT JOIN client_client_tmp cct ON cct.id_client_tmp = vt.id_client
    LEFT JOIN (SELECT id_vente, SUM(montant) AS s FROM paiements_tmp GROUP BY id_vente) p ON p.id_vente = vt.id
    WHERE vt.is_sync = 0 AND vt.type_paiement <> 'total'
      AND vt.montant - COALESCE(p.s, 0) >= :minimum
  ) x
  WHERE x.id_client IS NOT NULL AND x.id_client <> :anonyme
  ORDER BY x.id_client`;

// Numéros des clients redevables, triés
async function idsRedevables(transaction) {
  const lignes = await sequelize.query(SQL, {
    replacements: { minimum: RESTE_MINIMUM, anonyme: ID_CLIENT_ANONYME },
    type: QueryTypes.SELECT,
    transaction,
  });
  return lignes.map(l => Number(l.id_client));
}

module.exports = { idsRedevables, RESTE_MINIMUM };
