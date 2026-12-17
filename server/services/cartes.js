// Cartes à code-barres (client et famille) : numéro, création, remplacement, code-barres.
//
// Numéro : 12 chiffres, uniquement des chiffres (le lecteur AQ-2210 tape en QWERTY sur un PC AZERTY :
// les chiffres se reconvertissent, pas les lettres ni le tiret). 11 chiffres tirés au hasard (le premier
// jamais 0) + 1 chiffre de contrôle (Luhn) : un numéro mal lu est détecté au lieu de tomber sur un autre titulaire.
// Unique pour toutes les cartes, client et famille confondues. Une seule carte active par titulaire.
const crypto = require('crypto');
const bwipjs = require('bwip-js');
const db = require('../models');
const { normaliserCode } = require('./stockEau');

const { Carte, Client, MembreFamille, sequelize } = db;

// Erreur à afficher telle quelle à l'utilisateur
class ErreurCarte extends Error {}

const TYPES = {
  client:  { modele: Client,        champ: 'id_client', libelle: 'client' },
  famille: { modele: MembreFamille, champ: 'id_membre', libelle: 'membre' },
};

// Chiffre de contrôle de Luhn pour une suite de chiffres
function cleLuhn(chiffres) {
  let somme = 0;
  for (let i = 0; i < chiffres.length; i++) {
    let n = Number(chiffres[chiffres.length - 1 - i]);
    if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9; }
    somme += n;
  }
  return String((10 - (somme % 10)) % 10);
}

// Vrai si la saisie est un numéro de carte bien formé (12 chiffres, clé correcte)
function numeroValide(numero) {
  const s = String(numero || '');
  return /^\d{12}$/.test(s) && cleLuhn(s.slice(0, 11)) === s[11];
}

// Numéro lu par le lecteur ou saisi : symboles AZERTY convertis en chiffres, espaces retirés
const normaliserNumero = valeur => normaliserCode(valeur);

function tirerNumero() {
  let base = String(crypto.randomInt(1, 10));
  for (let i = 0; i < 10; i++) base += String(crypto.randomInt(0, 10));
  return base + cleLuhn(base);
}

async function genererNumero(transaction) {
  for (let essai = 0; essai < 20; essai++) {
    const numero = tirerNumero();
    if (!(await Carte.findOne({ where: { numero }, transaction }))) return numero;
  }
  throw new Error('Impossible de tirer un numéro de carte libre.');
}

const nomComplet = t => [t.nom, t.prenom].filter(Boolean).join(' ');

function typeConnu(type) {
  const def = TYPES[type];
  if (!def) throw new ErreurCarte('Type de carte inconnu.');
  return def;
}

// Titulaire utilisable : client non supprimé, membre actif
async function chargerTitulaire(type, id, transaction) {
  const def = typeConnu(type);
  const titulaire = await def.modele.findByPk(Number(id) || 0, { transaction });
  const utilisable = titulaire && (type === 'client' ? !titulaire.deletedAt : titulaire.actif);
  if (!utilisable) throw new ErreurCarte(`Ce ${def.libelle} est introuvable ou désactivé.`);
  return titulaire;
}

function carteActive(type, idTitulaire, transaction) {
  const def = typeConnu(type);
  return Carte.findOne({ where: { type, [def.champ]: idTitulaire, actif: true }, transaction });
}

async function creerCarte(type, titulaire, idUser, transaction) {
  const def = typeConnu(type);
  return Carte.create({
    numero: await genererNumero(transaction),
    type,
    [def.champ]: titulaire.id,
    id_user: idUser || null,
  }, { transaction });
}

// Cartes à imprimer pour une liste de titulaires : la carte active, créée si besoin.
// Retourne [{ carte, titulaire, nom, nouvelle }] dans l'ordre demandé (doublons ignorés).
async function cartesAImprimer({ type, ids, idUser, transaction }) {
  typeConnu(type);
  const uniques = [...new Set([].concat(ids || []).map(Number).filter(Boolean))];
  if (!uniques.length) throw new ErreurCarte('Choisissez au moins une personne.');

  const resultat = [];
  for (const id of uniques) {
    const titulaire = await chargerTitulaire(type, id, transaction);
    let carte = await carteActive(type, titulaire.id, transaction);
    const nouvelle = !carte;
    if (!carte) carte = await creerCarte(type, titulaire, idUser, transaction);
    resultat.push({ carte, titulaire, nom: nomComplet(titulaire), nouvelle });
  }
  return resultat;
}

// Carte perdue ou abîmée : l'ancienne est désactivée, une nouvelle (nouveau numéro) la remplace
// et reprend son solde (Étape 4 : par un transfert écrit dans le relevé des deux cartes, services/carteComptes.js).
// Une carte famille n'a pas de solde : les compteurs du membre comptent sur toutes ses cartes.
async function remplacerCarte({ type, id, motif, idUser, transaction }) {
  const raison = String(motif || '').trim();
  if (!raison) throw new ErreurCarte('Indiquez pourquoi la carte est remplacée (perdue, abîmée…).');
  const titulaire = await chargerTitulaire(type, id, transaction);
  const ancienne = await carteActive(type, titulaire.id, transaction);
  if (!ancienne) throw new ErreurCarte('Cette personne n’a pas encore de carte : utilisez « Générer / imprimer la carte ».');

  const nouvelle = await creerCarte(type, titulaire, idUser, transaction);
  await require('./carteComptes').transfererSolde({ ancienne, nouvelle, id_user: idUser }, transaction);
  await ancienne.reload({ transaction });
  await nouvelle.reload({ transaction });
  await ancienne.update({
    actif: false,
    remplacee_par: nouvelle.id,
    motif_desactivation: raison.slice(0, 255),
    date_desactivation: new Date(),
  }, { transaction });
  return { ancienne, nouvelle, titulaire };
}

// Désactive la carte active d'un titulaire (ex. membre désactivé). Sans carte : rien à faire.
async function desactiverCarte({ type, idTitulaire, motif, transaction }) {
  const carte = await carteActive(type, idTitulaire, transaction);
  if (carte) {
    await carte.update({ actif: false, motif_desactivation: motif || null, date_desactivation: new Date() }, { transaction });
  }
  return carte;
}

// Numéro de la carte active par titulaire : { id_titulaire: numero } (colonne « Carte » des listes)
async function numerosActifs(type) {
  const def = typeConnu(type);
  const cartes = await Carte.findAll({ where: { type, actif: true }, attributes: [def.champ, 'numero'], raw: true });
  return Object.fromEntries(cartes.map(c => [c[def.champ], c.numero]));
}

// Code-barres Code 128 du numéro, en SVG (dessiné sur le serveur : l'impression ne dépend d'aucun site externe)
function codeBarresSVG(numero) {
  // preserveAspectRatio="none" : le SVG remplit exactement la zone prévue sur la carte
  return bwipjs.toSVG({ bcid: 'code128', text: String(numero), height: 12, includetext: false })
    .replace('<svg ', '<svg preserveAspectRatio="none" ');
}

module.exports = {
  ErreurCarte,
  cleLuhn,
  numeroValide,
  normaliserNumero,
  genererNumero,
  cartesAImprimer,
  remplacerCarte,
  desactiverCarte,
  carteActive,
  numerosActifs,
  codeBarresSVG,
  nomComplet,
  avecTransaction: travail => sequelize.transaction(travail),
};
