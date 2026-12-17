// Relevé de salaire du mois d'un agent (demande du 2026-11-30) : explique le montant à payer ligne par ligne.
// Même calcul que la génération de la paie (salaireController.execute) :
//   Salaire du mois = salaire de base − retenues − jours non payés ;  À payer = salaire du mois + gratifications − crédits.
// Avant la génération : calcul en direct (PROVISOIRE). Après : chiffres enregistrés dans « salaires » au moment de la
// génération (le relevé ne change plus si le salaire de base change ensuite). Décisions : tous les agents actifs (même
// sans ligne), les 4 types (crédit, gratification, retenue, jours non payés), admin seul, A5, « Relevé de salaire ».
const { Op } = require('sequelize');
const db = require('../models');

const { Personnel, MontantPersonnel, PersonnelAvance, Salaire, Profil } = db;

const MOIS_FR = ['', 'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
  'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const LIBELLES = { credit: 'Crédit', gratification: 'Gratification', retenue: 'Retenue', jours_non_payes: 'Jours non payés' };

class ErreurReleveSalaire extends Error {}

const arrondi = n => Math.round((Number(n) || 0) * 100) / 100;

function lirePeriode({ mois, annee } = {}) {
  const maintenant = new Date();
  const m = mois === undefined || mois === '' ? maintenant.getMonth() + 1 : Number(mois);
  const a = annee === undefined || annee === '' ? maintenant.getFullYear() : Number(annee);
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new ErreurReleveSalaire('Mois invalide.');
  if (!Number.isInteger(a) || a < 2000 || a > 2100) throw new ErreurReleveSalaire('Année invalide.');
  return { mois: m, annee: a, libelle: `${MOIS_FR[m]} ${a}` };
}

// Relevé d'un agent à partir de ses lignes du mois, de son salaire de base et de la paie générée (ou non)
function calculer(personnel, lignesAvance, salaireBaseActuel, paie) {
  const somme = type => arrondi(lignesAvance.filter(l => l.type === type).reduce((s, l) => s + Math.abs(Number(l.montant)), 0));
  const lignes = lignesAvance.map(l => ({
    id: l.id,
    date: `${String(l.jour || 1).padStart(2, '0')}/${String(l.mois).padStart(2, '0')}/${l.annee}`,
    jour: l.jour || 0,
    type: l.type,
    libelle: LIBELLES[l.type] || l.type,
    observation: l.observation,
    montant: Math.abs(Number(l.montant)),
  })).sort((x, y) => x.jour - y.jour || x.id - y.id);

  let base;
  let retenues;
  let joursNonPayes;
  let credits;
  let gratifications;
  if (paie) {
    // Chiffres figés à la génération (anciennes paies sans détail : salaire du mois enregistré + avances du mois)
    retenues = paie.montant_retenue !== null && paie.montant_retenue !== undefined ? arrondi(paie.montant_retenue) : somme('retenue');
    joursNonPayes = paie.montant_jours_non_payes !== null && paie.montant_jours_non_payes !== undefined ? arrondi(paie.montant_jours_non_payes) : somme('jours_non_payes');
    base = paie.salaire_base !== null && paie.salaire_base !== undefined
      ? arrondi(paie.salaire_base)
      : arrondi(Number(paie.montant_salaire) + retenues + joursNonPayes);
    credits = arrondi(Math.abs(Number(paie.montant_credit) || 0));
    gratifications = arrondi(Math.abs(Number(paie.montant_gratification) || 0));
  } else {
    base = arrondi(salaireBaseActuel);
    retenues = somme('retenue');
    joursNonPayes = somme('jours_non_payes');
    credits = somme('credit');
    gratifications = somme('gratification');
  }
  const salaireMois = paie ? arrondi(paie.montant_salaire) : arrondi(base - retenues - joursNonPayes);
  const aPayer = arrondi(salaireMois + gratifications - credits);
  return {
    personnel,
    nom: [personnel.nom, personnel.prenom].filter(Boolean).join(' '),
    profil: personnel.profil ? personnel.profil.libelle : null,
    base,
    sansSalaireDeBase: !paie && (salaireBaseActuel === null || salaireBaseActuel === undefined),
    diminutions: lignes.filter(l => l.type === 'retenue' || l.type === 'jours_non_payes'),
    ajouts: lignes.filter(l => l.type === 'gratification'),
    deductions: lignes.filter(l => l.type === 'credit'),
    retenues, joursNonPayes, credits, gratifications,
    salaireMois,
    aPayer,
    negatif: aPayer < 0 || salaireMois < 0,
    genere: !!paie,
    dateGeneration: paie ? paie.createdAt : null,
  };
}

// Relevés du mois : agents actifs + agents payés ce mois-là (même devenus inactifs), triés par nom.
// idPersonnel : un seul agent.
async function relevesDuMois({ mois, annee, idPersonnel } = {}) {
  const periode = lirePeriode({ mois, annee });
  const paies = await Salaire.findAll({ where: { mois: periode.mois, annee: periode.annee } });
  const paieDe = Object.fromEntries(paies.map(p => [p.id_personnel, p]));
  const filtreAgent = idPersonnel ? { id: Number(idPersonnel) || 0 } : {};
  const personnels = await Personnel.findAll({
    where: {
      ...filtreAgent,
      [Op.or]: [
        { etat: true, deletedAt: null },
        { id: { [Op.in]: paies.map(p => p.id_personnel) } },
      ],
    },
    include: [
      { model: MontantPersonnel, required: false },
      { model: Profil, as: 'profil', attributes: ['libelle'], required: false },
    ],
    order: [['nom', 'ASC'], ['prenom', 'ASC']],
  });
  if (idPersonnel && !personnels.length) throw new ErreurReleveSalaire('Agent introuvable.');
  const avances = await PersonnelAvance.findAll({
    where: { mois: periode.mois, annee: periode.annee, id_personnel: { [Op.in]: personnels.map(p => p.id) } },
  });
  const releves = personnels.map(p => calculer(
    p,
    avances.filter(a => a.id_personnel === p.id),
    p.MontantPersonnel ? p.MontantPersonnel.salaire : null,
    paieDe[p.id] || null,
  ));
  return { periode, releves, genere: paies.length > 0 };
}

module.exports = { ErreurReleveSalaire, MOIS_FR, LIBELLES, lirePeriode, calculer, relevesDuMois };
