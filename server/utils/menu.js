const { Op } = require('sequelize');
const MENU = require('../config/menu');
const { aLaPermission } = require('../middleware/autorise');
const { aujourdhui } = require('../services/rapport/periode');

// Un lien est visible si le profil a la permission et fait partie des profils autorisés (s'il y en a),
// et si sa condition « si » (facultative, ex. stock réel activé) est vraie
function visible(profil, item) {
  if (item.si && !item.si()) return false;
  if (item.profils && !item.profils.includes(profil)) return false;
  return !item.perm || aLaPermission(profil, item.perm);
}

// Lien actif : adresse identique, sinon le plus long préfixe (ex. /dashboard pour /dashboard/index/10/2026)
function estSurChemin(chemin, prefixe) {
  return chemin === prefixe || chemin.startsWith(prefixe.endsWith('/') ? prefixe : prefixe + '/');
}

// Construit le menu de l'utilisateur : filtré selon son profil, avec les adresses, le lien actif et les compteurs.
function construireMenu({ profil, chemin, compteurs = {}, ctx }) {
  const resolu = [];
  let section = null;

  const pousser = item => {
    if (section) { resolu.push(section); section = null; }
    resolu.push(item);
  };

  for (const item of MENU) {
    if (item.section) { section = { section: item.section }; continue; }

    if (item.groupe) {
      if (item.profils && !item.profils.includes(profil)) continue;
      const liens = item.liens
        .filter(l => visible(profil, l))
        .map(l => ({ lien: l.lien, href: typeof l.href === 'function' ? l.href(ctx) : l.href, actifSi: l.actifSi, compteur: compteurs[l.compteur] || 0 }));
      if (liens.length) pousser({ groupe: item.groupe, icone: item.icone, liens });
    } else if (visible(profil, item)) {
      pousser({ lien: item.lien, icone: item.icone, href: typeof item.href === 'function' ? item.href(ctx) : item.href, actifSi: item.actifSi, compteur: compteurs[item.compteur] || 0 });
    }
  }

  // Lien actif : le plus long préfixe correspondant à l'adresse demandée
  let meilleur = null, longueur = -1;
  const candidats = [];
  resolu.forEach(i => {
    if (i.groupe) i.liens.forEach(l => candidats.push(l));
    else if (!i.section) candidats.push(i);
  });
  for (const l of candidats) {
    for (const p of [l.href, l.actifSi].filter(Boolean)) {
      const prefixe = p.replace(/\/+$/, '') || '/';
      if (estSurChemin(chemin, prefixe) && prefixe.length > longueur) { meilleur = l; longueur = prefixe.length; }
    }
  }
  if (meilleur) meilleur.actif = true;

  resolu.forEach((i, n) => {
    if (!i.groupe) return;
    i.id = `menu-groupe-${n}`;
    i.ouvert = i.liens.some(l => l.actif);
    i.compteur = i.liens.reduce((s, l) => s + l.compteur, 0);
  });

  return resolu;
}

// Compteurs affichés en pastille : seulement ceux que le profil peut voir.
// En cas d'erreur, les compteurs restent à 0 et la page s'affiche normalement.
async function calculerCompteurs(profil, idUser) {
  const db = require('../models');
  const caisse = require('../services/caisse');
  const compteurs = {};
  const nonValide = { [Op.or]: [{ isValid: false }, { isValid: null }] };
  const taches = [];

  if (aLaPermission(profil, 'commandes')) {
    const debut = new Date(); debut.setHours(0, 0, 0, 0);
    const fin = new Date(debut); fin.setDate(fin.getDate() + 1);
    taches.push(db.Commande.count({ where: { statut: 'en attente', date_commande: { [Op.gte]: debut, [Op.lt]: fin } } })
      .then(n => { compteurs.commandesJour = n; }));
  }
  if (aLaPermission(profil, 'reservations')) {
    taches.push(db.Reservation.count({ where: { date_livraison: aujourdhui(), is_livre: false } })
      .then(n => { compteurs.reservationsJour = n; }));
  }
  if (aLaPermission(profil, 'mvt_matieres')) {
    taches.push(db.MvtMatiere.count({ where: nonValide }).then(n => { compteurs.matieresNonValidees = n; }));
  }
  if (aLaPermission(profil, 'depenses')) {
    taches.push(db.Depense.count({ where: nonValide }).then(n => { compteurs.depensesNonValidees = n; }));
  }

  // Revendeurs du jour : demandes à valider et/ou chargements à faire aujourd'hui, selon le profil
  const peutValider = aLaPermission(profil, 'journees_revendeur.valider');
  const peutCharger = aLaPermission(profil, 'journees_revendeur.charger');
  const peutRetour = aLaPermission(profil, 'journees_revendeur.retour');
  if (peutValider || peutCharger || peutRetour) {
    const statuts = [...(peutValider ? ['demandee'] : []), ...(peutCharger ? ['validee'] : [])];
    taches.push(Promise.all([
      statuts.length ? db.ChargementRevendeur.count({
        where: { statut: { [Op.in]: statuts } },
        include: [{ model: db.JourneeRevendeur, as: 'journee', where: { date_journee: aujourdhui(), statut: 'ouverte' }, attributes: [] }],
      }) : 0,
      // Retours du soir à faire : journées clôturées sans retour (y compris des jours précédents)
      peutRetour ? db.JourneeRevendeur.count({ where: { statut: 'cloturee' } }) : 0,
    ]).then(([a, b]) => { compteurs.revendeursJour = a + b; }));
  }

  // À vérifier (admin) : anomalies de retour, clôtures de secours et anomalies de l'application « BAMTI Usine »
  if (aLaPermission(profil, 'revendeurs.verifier')) {
    taches.push(Promise.all([
      db.RetourRevendeur.count({ where: { anomalie: true, anomalie_verifiee_par: null } }),
      db.JourneeRevendeur.count({ where: { cloture_par: 'gestionnaire', secours_verifie_par: null } }),
      db.MouvementStock.count({ where: { anomalie: true, source: 'mobile', anomalie_verifiee_par: null } }),
      // Commandes livrées par un revendeur après leur libération
      db.CommandePrise.count({ where: { action: 'livree', anomalie: true, anomalie_verifiee_par: null } }),
      // Envois de l'application revendeur forcés par le gestionnaire (correction G1)
      db.EnvoiRefuse.count({ where: { statut: 'acceptee', decide_par: { [require('sequelize').Op.ne]: null }, verifie_par: null } }),
    ]).then(([a, b, c, d, e]) => { compteurs.aVerifier = a + b + c + d + e; }));
  }

  // Envois refusés de l'application revendeur en attente de décision (gestionnaire, admin)
  if (aLaPermission(profil, 'revendeurs.envois')) {
    taches.push(db.EnvoiRefuse.count({ where: { statut: 'en_attente' } }).then(n => { compteurs.envoisRefuses = n; }));
  }

  // Services de l'usine : fins de service demandées sur la tablette, à confirmer (gestionnaire, admin)
  if (aLaPermission(profil, 'services_usine')) {
    taches.push(db.ServiceUsine.count({ where: { statut: 'fin_demandee' } }).then(n => { compteurs.servicesAConfirmer = n; }));
  }

  // Tournées en retard (Étape 3 F7) : parties un jour d'avant et pas rentrées
  if (aLaPermission(profil, 'tournees.suivi')) {
    taches.push(db.Tournee.count({ where: { statut: 'partie', date_tournee: { [Op.lt]: aujourdhui() } } })
      .then(n => { compteurs.tourneesEnRetard = n; }));
  }

  // Sorties chauffeur (F3) : sorties autorisées du jour, bon à remettre au chauffeur (caissière, admin)
  if (aLaPermission(profil, 'sorties.imprimer') && require('../config/stock').bonsActifs) {
    taches.push(db.SortieChauffeur.count({ where: { statut: 'autorisee', date_sortie: aujourdhui() } })
      .then(n => { compteurs.sortiesAImprimer = n; }));
  }

  // Sorties chauffeur (F6) : rentrées, ventes pas encore réparties (admin, gestionnaire)
  if (aLaPermission(profil, 'sorties.repartir') && require('../config/stock').bonsActifs) {
    taches.push(db.SortieChauffeur.count({ where: { statut: 'rentree' } }).then(n => { compteurs.sortiesARepartir = n; }));
  }

  if (idUser && aLaPermission(profil, 'caisse.cloturer')) {
    taches.push(caisse.journeesACloturer(idUser).then(j => { compteurs.journeesACloturer = j.length; }));
  }
  if (idUser && aLaPermission(profil, 'caisse.recevoir')) {
    taches.push(caisse.nbRemisesARecevoir(idUser).then(n => { compteurs.remisesARecevoir = n; }));
  }

  const resultats = await Promise.allSettled(taches);
  resultats.filter(r => r.status === 'rejected')
    .forEach(r => console.error('Erreur lors du calcul d’un compteur du menu :', r.reason));
  return compteurs;
}

module.exports = { construireMenu, calculerCompteurs };
