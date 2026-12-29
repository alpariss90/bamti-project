// Rapport journalier d'un utilisateur (fonctionnalité 2, 2026-12-28) : tout ce qu'une personne a fait un jour donné.
// Admin seul (droit `rapports.utilisateur`). Une page par personne et par jour, imprimable / PDF, sur le modèle du
// rapport d'un service de l'usine (services/rapportServiceUsine.js).
//
// F2 : profil caissier (ventes, versements, ventes annulées, bons de ticket remis, cartes, réservations, caisse).
// F3 : profil gestionnaire = le bloc du caissier + ses opérations de gestion (sections génériques, blocGestion).
// F4 : profil revendeur = sa journée (blocRevendeur) : chargements, ventes et versements reçus du téléphone,
//      commandes, envois refusés, clôture, retour du soir, caisse.
//
// Le « jour » : colonnes DATE (date_vente, paiements.date, caisse_journees.date) comparées à la date ; colonnes
// DATETIME (heure de saisie, d'annulation, de remise…) par DATE(colonne), comme le tableau de bord.
const { QueryTypes } = require('sequelize');
const db = require('../models');
const { ID_CLIENT_ANONYME } = require('../config/constantes');
const { montantEncaisse } = require('./caisse');
const { formaterCode } = require('./stockEau');

const { User } = db;

// Profils qui ont un rapport (l'admin = le patron n'en a pas ; l'usine a le rapport de son service)
const PROFILS = ['caissier', 'gestionnaire', 'revendeur'];

const estDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
// Date en JJ/MM/AAAA, que la colonne soit une DATE (texte « AAAA-MM-JJ ») ou une DATETIME (objet Date)
const jourFR = v => {
  if (!v) return '';
  if (v instanceof Date) return v.toLocaleDateString('fr-FR', { timeZone: 'Africa/Niamey', day: '2-digit', month: '2-digit', year: 'numeric' });
  return String(v).slice(0, 10).split('-').reverse().join('/');
};
const nombre = v => Number(v) || 0;
const arrondi = n => Math.round(n * 100) / 100;

function requete(sql, jour, idUser) {
  return db.sequelize.query(sql, { replacements: { jour, id: idUser }, type: QueryTypes.SELECT });
}

const NOM_CLIENT = `CASE WHEN c.id = ${ID_CLIENT_ANONYME} THEN 'Client de passage (Anonyme)'
  ELSE TRIM(CONCAT(COALESCE(c.nom, ''), ' ', COALESCE(c.prenom, ''))) END`;

// D'où vient une vente (bonus_origine est toujours rempli depuis les bonus ; vide = ancienne vente ou réservation)
const ORIGINE = {
  vente: 'Vente', carte: 'Chargement de carte', ticket: 'Ticket', commande: 'Commande', sortie: 'Sortie chauffeur',
};
const TYPE_VENTE = { usine: 'à l’usine', livrer: 'livrée', carte: 'carte' };

// ── Connexions du jour (user_logs) ───────────────────────────────────────────
async function connexions(jour, idUser) {
  const lignes = await requete(`
    SELECT action, source, date_action FROM user_logs
    WHERE id_user = :id AND DATE(date_action) = :jour ORDER BY date_action ASC, id ASC`, jour, idUser);
  const de = a => lignes.filter(l => l.action === a);
  const entrees = de('connexion');
  const sorties = de('deconnexion');
  return {
    nombre: entrees.length,
    premiere: entrees.length ? entrees[0].date_action : null,
    derniere: sorties.length ? sorties[sorties.length - 1].date_action : null,
    mobile: entrees.some(l => l.source === 'mobile'),
  };
}

// ── Ventes du jour enregistrées par la personne ──────────────────────────────
async function ventes(jour, idUser) {
  const lignes = await requete(`
    SELECT v.id, v.createdAt, v.type_vente, v.quantite, COALESCE(v.bonus, 0) AS bonus, v.montant,
           v.prix_unitaire, v.type_paiement, v.bonus_origine, v.id_sortie, ${NOM_CLIENT} AS client,
           (SELECT COALESCE(SUM(p.montant), 0) FROM paiements p WHERE p.id_vente = v.id AND p.date = :jour) AS paye_jour,
           (SELECT COALESCE(SUM(p.montant), 0) FROM paiements p WHERE p.id_vente = v.id) AS paye_total,
           (SELECT b.code FROM bons_enlevement b WHERE b.origine_type = 'vente' AND b.origine_id = v.id
              ORDER BY b.id DESC LIMIT 1) AS bon,
           (SELECT r.id FROM reservations r WHERE r.id_vente = v.id LIMIT 1) AS id_reservation
    FROM ventes v LEFT JOIN clients c ON c.id = v.id_client
    WHERE v.user = :id AND v.date_vente = :jour
    ORDER BY v.createdAt ASC, v.id ASC`, jour, idUser);

  const liste = lignes.map(v => {
    const montant = nombre(v.montant);
    const origine = v.id_reservation ? 'Réservation' : (ORIGINE[v.bonus_origine] || 'Vente');
    return {
      id: v.id, heure: v.createdAt, client: v.client || '?', origine,
      type: TYPE_VENTE[v.type_vente] || v.type_vente,
      quantite: nombre(v.quantite), bonus: nombre(v.bonus), prix: nombre(v.prix_unitaire), montant,
      payeJour: nombre(v.paye_jour), reste: arrondi(Math.max(0, montant - nombre(v.paye_total))),
      bon: v.bon ? formaterCode(v.bon) : null,
    };
  });

  const somme = (cle, l = liste) => arrondi(l.reduce((s, v) => s + v[cle], 0));
  const parOrigine = {};
  for (const v of liste) {
    const o = parOrigine[v.origine] || (parOrigine[v.origine] = { origine: v.origine, nombre: 0, quantite: 0, montant: 0 });
    o.nombre++;
    o.quantite += v.quantite;
    o.montant = arrondi(o.montant + v.montant);
  }
  return {
    liste,
    totaux: {
      nombre: liste.length, quantite: somme('quantite'), bonus: somme('bonus'), montant: somme('montant'),
      payeJour: somme('payeJour'), reste: somme('reste'), parOrigine: Object.values(parOrigine),
    },
  };
}

// ── Versements reçus ce jour-là (paiements.id_user) : ventes du jour et anciennes dettes ──
async function versements(jour, idUser) {
  const lignes = await requete(`
    SELECT p.id, p.createdAt, p.montant, p.id_vente, v.date_vente, ${NOM_CLIENT} AS client
    FROM paiements p
    LEFT JOIN ventes v ON v.id = p.id_vente
    LEFT JOIN clients c ON c.id = v.id_client
    WHERE p.id_user = :id AND p.date = :jour AND p.montant <> 0
    ORDER BY p.createdAt ASC, p.id ASC`, jour, idUser);
  const liste = lignes.map(p => ({
    id: p.id, heure: p.createdAt, montant: nombre(p.montant), idVente: p.id_vente, client: p.client || '?',
    dateVente: p.date_vente,
    ancienne: !!p.date_vente && String(p.date_vente).slice(0, 10) < jour,
  }));
  const total = l => arrondi(l.reduce((s, p) => s + p.montant, 0));
  return {
    liste,
    totaux: {
      nombre: liste.length, total: total(liste),
      jour: total(liste.filter(p => !p.ancienne)), anciennes: total(liste.filter(p => p.ancienne)),
      nbAnciennes: liste.filter(p => p.ancienne).length,
    },
  };
}

// ── Ventes annulées PAR la personne ce jour-là (ventes_annuler.user = qui a annulé) ──
async function ventesAnnulees(jour, idUser) {
  const lignes = await requete(`
    SELECT va.id, va.createdAt, va.date_vente, va.quantite, va.montant, va.observation, ${NOM_CLIENT} AS client
    FROM ventes_annuler va LEFT JOIN clients c ON c.id = va.id_client
    WHERE va.user = :id AND DATE(va.createdAt) = :jour
    ORDER BY va.createdAt ASC`, jour, idUser);
  return lignes.map(v => ({
    id: v.id, heure: v.createdAt, dateVente: v.date_vente, client: v.client || '?',
    quantite: nombre(v.quantite), montant: nombre(v.montant), motif: v.observation || '',
  }));
}

// ── Bons de ticket remis ce jour-là (« Remettre le bon ») ────────────────────
async function ticketsRemis(jour, idUser) {
  const lignes = await requete(`
    SELECT t.id, t.date_remise_bon, t.quantite, COALESCE(t.bonus, 0) AS bonus, t.nom_chauffeur, t.marque_voiture,
           t.statut, ${NOM_CLIENT} AS client
    FROM tickets t LEFT JOIN clients c ON c.id = t.id_client
    WHERE t.id_user_remise = :id AND DATE(t.date_remise_bon) = :jour
    ORDER BY t.date_remise_bon ASC`, jour, idUser);
  return lignes.map(t => ({
    id: t.id, heure: t.date_remise_bon, client: t.client || '?', quantite: nombre(t.quantite), bonus: nombre(t.bonus),
    personne: [t.nom_chauffeur, t.marque_voiture].filter(Boolean).join(' · '), statut: t.statut,
  }));
}

// ── Opérations sur les cartes (carte_mouvements.id_user) ─────────────────────
const TYPE_CARTE = {
  chargement: 'Chargement (carte client)', retrait: 'Retrait (carte client)', dotation: 'Dotation (famille)',
  exception: 'Exception (famille)', annulation: 'Annulation', transfert_sortant: 'Transfert (carte remplacée)',
  transfert_entrant: 'Transfert (nouvelle carte)',
};
async function cartes(jour, idUser) {
  const lignes = await requete(`
    SELECT m.id, m.date_operation, m.type, m.quantite, m.motif, ca.numero, ca.type AS type_carte,
           CASE WHEN ca.type = 'famille' THEN TRIM(CONCAT(COALESCE(mf.nom, ''), ' ', COALESCE(mf.prenom, '')))
                ELSE ${NOM_CLIENT} END AS titulaire,
           b.code AS bon, v.montant
    FROM carte_mouvements m
    LEFT JOIN cartes ca ON ca.id = m.id_carte
    LEFT JOIN clients c ON c.id = ca.id_client
    LEFT JOIN membres_famille mf ON mf.id = ca.id_membre
    LEFT JOIN bons_enlevement b ON b.id = m.id_bon
    LEFT JOIN ventes v ON v.id = m.id_vente
    WHERE m.id_user = :id AND DATE(m.date_operation) = :jour
      AND m.type NOT IN ('transfert_sortant', 'transfert_entrant')
    ORDER BY m.date_operation ASC, m.id ASC`, jour, idUser);
  return lignes.map(m => ({
    id: m.id, heure: m.date_operation, type: m.type, libelle: TYPE_CARTE[m.type] || m.type,
    titulaire: m.titulaire || '?', numero: m.numero, quantite: nombre(m.quantite), bon: m.bon ? formaterCode(m.bon) : null,
    montant: m.montant === null || m.montant === undefined ? null : nombre(m.montant), motif: m.motif || '',
  }));
}

// ── Réservations prises ce jour-là (reservations.user) ──────────────────────
async function reservations(jour, idUser) {
  const lignes = await requete(`
    SELECT r.id, r.createdAt, r.nom_prenom, r.telephone, r.qte, r.prix_unitaire, r.date_livraison, r.is_livre,
           (r.id_vente IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ventes v WHERE v.id = r.id_vente)) AS annulee
    FROM reservations r
    WHERE r.user = :id AND DATE(r.createdAt) = :jour
    ORDER BY r.createdAt ASC`, jour, idUser);
  return lignes.map(r => ({
    id: r.id, heure: r.createdAt, nom: r.nom_prenom, telephone: r.telephone, quantite: nombre(r.qte),
    montant: arrondi(nombre(r.qte) * nombre(r.prix_unitaire)), dateLivraison: r.date_livraison,
    livree: !!r.is_livre, annulee: !!nombre(r.annulee),
  }));
}

// ── Caisse : encaissé du jour, clôture, remise (dernière remise de la journée), écart ──
const ETAT_REMISE = { en_attente: 'En attente', recue: 'Reçue', refusee: 'Refusée', annulee: 'Annulée' };
async function caisse(jour, idUser) {
  const encaisse = await montantEncaisse(idUser, jour);
  const [journee] = await requete(`
    SELECT j.id, j.createdAt, j.montant_encaisse, j.montant_detenu, j.id_detenteur, d.nom AS detenteur
    FROM caisse_journees j LEFT JOIN users d ON d.id = j.id_detenteur
    WHERE j.id_user = :id AND j.date = :jour`, jour, idUser);
  if (!journee) return { encaisse, cloturee: false };

  const [remise] = await requete(`
    SELECT r.id, r.statut, r.createdAt, r.date_reponse, r.commentaire_refus, u.nom AS destinataire,
           l.montant_attendu, l.montant_remis, l.commentaire_ecart
    FROM caisse_remise_lignes l
    JOIN caisse_remises r ON r.id = l.id_remise
    LEFT JOIN users u ON u.id = r.id_destinataire
    WHERE l.id_journee = ${Number(journee.id)}
    ORDER BY l.id DESC LIMIT 1`, jour, idUser);
  return {
    encaisse,
    cloturee: true,
    clotureLe: journee.createdAt,
    montantCloture: nombre(journee.montant_encaisse),
    detenteur: journee.id_detenteur === idUser ? null : journee.detenteur,
    remise: remise ? {
      destinataire: remise.destinataire || '?', statut: ETAT_REMISE[remise.statut] || remise.statut,
      statutBrut: remise.statut, envoyeeLe: remise.createdAt, reponseLe: remise.date_reponse,
      attendu: nombre(remise.montant_attendu), remis: nombre(remise.montant_remis),
      ecart: arrondi(nombre(remise.montant_remis) - nombre(remise.montant_attendu)),
      commentaire: remise.commentaire_ecart || '', motifRefus: remise.commentaire_refus || '',
    } : null,
  };
}

// Bloc commun aux profils qui tiennent une caisse (caissier ; le gestionnaire le reprend en F3)
async function blocCaisse(jour, idUser) {
  const [v, p, annulees, tickets, opCartes, resas, c] = await Promise.all([
    ventes(jour, idUser), versements(jour, idUser), ventesAnnulees(jour, idUser), ticketsRemis(jour, idUser),
    cartes(jour, idUser), reservations(jour, idUser), caisse(jour, idUser),
  ]);
  return { ventes: v, versements: p, annulees, tickets, cartes: opCartes, reservations: resas, caisse: c };
}

// ═══ Gestionnaire (F3) : opérations de gestion, en sections génériques ═══════════════════════════════════════
// Une section = { cle, titre, colonnes: [{ t: titre, k: clé, type: 'heure' | 'nb' | 'F' | 'texte' }], lignes, note }.
// Une ligne par opération (heure = moment où elle a été faite) ; une section vide n'est pas affichée.
const COL_HEURE = { t: 'Heure', k: 'heure', type: 'heure' };
const section = (cle, titre, colonnes, lignes, note = '') => ({ cle, titre, colonnes: [COL_HEURE, ...colonnes], lignes, note });
const parHeure = l => l.sort((a, b) => new Date(a.heure) - new Date(b.heure));
const ETAT_COMMANDE = { 'en attente': 'En attente', 'livrée': 'Livrée', 'annulée': 'Annulée' };

// Commandes créées, modifiées, annulées (F1) et libérées (prise d'un revendeur retirée) par la personne
async function sectionCommandes(jour, id) {
  const base = `SELECT co.id, co.quantite, co.prix_unitaire, co.statut, co.date_commande, ${NOM_CLIENT} AS client,
    co.createdAt, co.date_modification, co.date_annulation FROM commandes co LEFT JOIN clients c ON c.id = co.id_client`;
  const [crees, modifiees, annulees, liberees] = await Promise.all([
    requete(`${base} WHERE co.id_user_creation = :id AND DATE(co.createdAt) = :jour`, jour, id),
    requete(`${base} WHERE co.id_user_modification = :id AND DATE(co.date_modification) = :jour`, jour, id),
    requete(`${base} WHERE co.id_user_annulation = :id AND DATE(co.date_annulation) = :jour`, jour, id),
    requete(`SELECT cp.id_commande AS id, cp.date_action, cp.motif, co.quantite, co.prix_unitaire, co.statut,
        co.date_commande, ${NOM_CLIENT} AS client, r.nom AS revendeur
      FROM commande_prises cp JOIN commandes co ON co.id = cp.id_commande LEFT JOIN clients c ON c.id = co.id_client
      LEFT JOIN users r ON r.id = cp.id_revendeur
      WHERE cp.id_user = :id AND cp.action = 'liberee' AND DATE(cp.date_action) = :jour`, jour, id),
  ]);
  const ligne = (co, action, heure, detail = '') => ({
    heure, action, numero: co.id, client: co.client || '?', sachets: nombre(co.quantite),
    montant: arrondi(nombre(co.quantite) * nombre(co.prix_unitaire)), detail,
    etat: ETAT_COMMANDE[co.statut] || co.statut,
  });
  const lignes = parHeure([
    ...crees.map(co => ligne(co, 'Créée', co.createdAt, `pour le ${jourFR(co.date_commande)}`)),
    ...modifiees.map(co => ligne(co, 'Modifiée', co.date_modification)),
    ...annulees.map(co => ligne(co, 'Annulée', co.date_annulation)),
    ...liberees.map(co => ligne(co, 'Libérée', co.date_action, `prise par ${co.revendeur || '?'}${co.motif ? ` — ${co.motif}` : ''}`)),
  ]);
  return section('commandes', 'Commandes', [
    { t: 'Action', k: 'action' }, { t: 'N°', k: 'numero' }, { t: 'Client', k: 'client' }, { t: 'Sachets', k: 'sachets', type: 'nb' },
    { t: 'Montant', k: 'montant', type: 'nb' }, { t: 'Détail', k: 'detail' }, { t: 'État aujourd’hui', k: 'etat' },
  ], lignes, 'Une commande validée par la personne apparaît dans ses ventes (origine « Commande »).');
}

// Dépenses saisies ou modifiées (F1) — la validation est faite par l'admin
async function sectionDepenses(jour, id) {
  const base = `SELECT d.id, d.montant_depense, d.observation, d.isValid, d.date_depense, d.createdAt, d.updatedAt,
    t.libelle AS type FROM depenses d LEFT JOIN type_depenses t ON t.id = d.id_type_depense`;
  const [saisies, modifiees] = await Promise.all([
    requete(`${base} WHERE d.id_user_creation = :id AND DATE(d.createdAt) = :jour`, jour, id),
    requete(`${base} WHERE d.id_user_modification = :id AND DATE(d.updatedAt) = :jour
      AND (d.id_user_creation IS NULL OR d.id_user_creation <> :id OR DATE(d.createdAt) <> :jour)`, jour, id),
  ]);
  const ligne = (d, action, heure) => ({
    heure, action, type: d.type || '?', montant: nombre(d.montant_depense), observation: d.observation || '',
    date: jourFR(d.date_depense), etat: d.isValid ? 'Validée' : 'En attente de validation',
  });
  const lignes = parHeure([...saisies.map(d => ligne(d, 'Saisie', d.createdAt)), ...modifiees.map(d => ligne(d, 'Modifiée', d.updatedAt))]);
  const total = arrondi(saisies.reduce((t, d) => t + nombre(d.montant_depense), 0));
  return section('depenses', 'Dépenses', [
    { t: 'Action', k: 'action' }, { t: 'Type', k: 'type' }, { t: 'Date de la dépense', k: 'date' },
    { t: 'Montant', k: 'montant', type: 'nb' }, { t: 'Observation', k: 'observation' }, { t: 'État aujourd’hui', k: 'etat' },
  ], lignes, saisies.length ? `Total des dépenses saisies ce jour-là : ${new Intl.NumberFormat('fr-FR').format(total)} F.` : '');
}

// Revendeurs : demandes saisies en secours, validées, annulées ; clôtures de secours
async function sectionRevendeurs(jour, id) {
  const base = `SELECT ch.id, ch.quantite_demandee, ch.quantite, ch.bonus, ch.statut, ch.motif_annulation, ch.createdAt,
    ch.date_validation, ch.updatedAt, b.code AS bon, u.nom AS revendeur
    FROM chargements_revendeur ch JOIN journees_revendeur j ON j.id = ch.id_journee
    LEFT JOIN users u ON u.id = j.id_user LEFT JOIN bons_enlevement b ON b.id = ch.id_bon`;
  const [secours, validees, annulees, clotures] = await Promise.all([
    requete(`${base} WHERE ch.id_user_demande = :id AND ch.source_demande = 'web' AND DATE(ch.createdAt) = :jour`, jour, id),
    requete(`${base} WHERE ch.id_user_validation = :id AND DATE(ch.date_validation) = :jour`, jour, id),
    requete(`${base} WHERE ch.id_user_annulation = :id AND ch.statut = 'annulee' AND DATE(ch.updatedAt) = :jour`, jour, id),
    requete(`SELECT j.date_journee, j.date_cloture, j.commentaire_cloture, u.nom AS revendeur FROM journees_revendeur j
      LEFT JOIN users u ON u.id = j.id_user
      WHERE j.id_user_cloture = :id AND j.cloture_par = 'gestionnaire' AND DATE(j.date_cloture) = :jour`, jour, id),
  ]);
  const lignes = parHeure([
    ...secours.map(c => ({ heure: c.createdAt, action: 'Demande saisie en secours', revendeur: c.revendeur, sachets: nombre(c.quantite_demandee), detail: '' })),
    ...validees.map(c => ({
      heure: c.date_validation, action: 'Demande validée', revendeur: c.revendeur, sachets: nombre(c.quantite),
      detail: `${c.bonus ? `+ ${nombre(c.bonus)} de bonus` : 'sans bonus'}${c.bon ? ` · bon ${formaterCode(c.bon)}` : ''}`,
    })),
    ...annulees.map(c => ({ heure: c.updatedAt, action: 'Demande annulée', revendeur: c.revendeur, sachets: nombre(c.quantite || c.quantite_demandee), detail: c.motif_annulation || '' })),
    ...clotures.map(j => ({
      heure: j.date_cloture, action: 'Clôture de secours', revendeur: j.revendeur, sachets: null,
      detail: `journée du ${jourFR(j.date_journee)}${j.commentaire_cloture ? ` — ${j.commentaire_cloture}` : ''}`,
    })),
  ]);
  return section('revendeurs', 'Revendeurs', [
    { t: 'Action', k: 'action' }, { t: 'Revendeur', k: 'revendeur' }, { t: 'Sachets', k: 'sachets', type: 'nb' }, { t: 'Détail', k: 'detail' },
  ], lignes);
}

// Envois refusés des revendeurs, décidés par la personne (forcés ou rejetés)
async function sectionEnvoisRefuses(jour, id) {
  const lignes = await requete(`SELECT e.type, e.statut, e.motif, e.motif_decision, e.decide_le, u.nom AS revendeur
    FROM envois_refuses e LEFT JOIN users u ON u.id = e.id_revendeur
    WHERE e.decide_par = :id AND DATE(e.decide_le) = :jour ORDER BY e.decide_le`, jour, id);
  return section('envois', 'Envois refusés des revendeurs', [
    { t: 'Décision', k: 'decision' }, { t: 'Revendeur', k: 'revendeur' }, { t: 'Élément', k: 'type' },
    { t: 'Motif du refus', k: 'motif' }, { t: 'Motif de la décision', k: 'motifDecision' },
  ], lignes.map(e => ({
    heure: e.decide_le, decision: e.statut === 'acceptee' ? 'Acceptation forcée' : 'Rejeté', revendeur: e.revendeur || '?',
    type: e.type === 'vente' ? 'Vente' : 'Versement', motif: e.motif || '', motifDecision: e.motif_decision || '',
  })));
}

// Argent reçu : remises acceptées ou refusées par la personne
async function sectionRemisesRecues(jour, id) {
  const lignes = await requete(`SELECT r.id, r.statut, r.date_reponse, r.commentaire_refus, u.nom AS expediteur, u.profil,
      SUM(l.montant_attendu) AS attendu, SUM(l.montant_remis) AS remis, COUNT(l.id) AS journees
    FROM caisse_remises r JOIN caisse_remise_lignes l ON l.id_remise = r.id LEFT JOIN users u ON u.id = r.id_expediteur
    WHERE r.id_destinataire = :id AND r.statut IN ('recue', 'refusee') AND DATE(r.date_reponse) = :jour
    GROUP BY r.id, r.statut, r.date_reponse, r.commentaire_refus, u.nom, u.profil ORDER BY r.date_reponse`, jour, id);
  const recues = lignes.filter(r => r.statut === 'recue');
  const total = arrondi(recues.reduce((t, r) => t + nombre(r.remis), 0));
  return section('remises', 'Argent reçu (remises de caisse)', [
    { t: 'Décision', k: 'decision' }, { t: 'De', k: 'de' }, { t: 'Attendu', k: 'attendu', type: 'nb' },
    { t: 'Remis', k: 'remis', type: 'nb' }, { t: 'Écart', k: 'ecart', type: 'nb' }, { t: 'Détail', k: 'detail' },
  ], lignes.map(r => ({
    heure: r.date_reponse, decision: r.statut === 'recue' ? 'Reçue' : 'Refusée',
    de: `${r.expediteur || '?'}${r.profil ? ` (${r.profil})` : ''}`, attendu: nombre(r.attendu), remis: nombre(r.remis),
    ecart: arrondi(nombre(r.remis) - nombre(r.attendu)),
    detail: `${nombre(r.journees)} journée(s)${r.commentaire_refus ? ` — ${r.commentaire_refus}` : ''}`,
  })), recues.length ? `Total reçu : ${new Intl.NumberFormat('fr-FR').format(total)} F.` : '');
}

// Tournées : feuilles créées, annulées ; départs et retours faits en secours sur le site
async function sectionTournees(jour, id) {
  const base = `SELECT t.id, t.code, t.type, t.livreur, t.immatriculation, t.motif_annulation, t.createdAt, t.date_depart,
      t.date_retour, t.updatedAt,
      (SELECT COUNT(*) FROM tournee_lignes l WHERE l.id_tournee = t.id) AS clients,
      (SELECT COALESCE(SUM(l.quantite_prevue), 0) FROM tournee_lignes l WHERE l.id_tournee = t.id) AS prevu,
      (SELECT COALESCE(SUM(l.bonus), 0) FROM tournee_lignes l WHERE l.id_tournee = t.id) AS bonus,
      (SELECT COALESCE(SUM(l.quantite_chargee), 0) FROM tournee_lignes l WHERE l.id_tournee = t.id) AS charge,
      (SELECT COALESCE(SUM(l.quantite_ramenee), 0) FROM tournee_lignes l WHERE l.id_tournee = t.id) AS ramene
    FROM tournees t`;
  const [creees, annulees, departs, retours] = await Promise.all([
    requete(`${base} WHERE t.id_user_creation = :id AND DATE(t.createdAt) = :jour`, jour, id),
    requete(`${base} WHERE t.id_user_annulation = :id AND t.statut = 'annulee' AND DATE(t.updatedAt) = :jour`, jour, id),
    requete(`${base} WHERE t.id_user_depart = :id AND DATE(t.date_depart) = :jour`, jour, id),
    requete(`${base} WHERE t.id_user_retour = :id AND DATE(t.date_retour) = :jour`, jour, id),
  ]);
  const TYPE = { commande: 'commandes', reservation: 'réservations' };
  const ligne = (t, action, heure, sachets, detail) => ({
    heure, action, feuille: `${formaterCode(t.code)} (${TYPE[t.type] || t.type})`,
    livreur: [t.livreur, t.immatriculation].filter(Boolean).join(' · '), clients: nombre(t.clients), sachets, detail,
  });
  const lignes = parHeure([
    ...creees.map(t => ligne(t, 'Feuille créée', t.createdAt, nombre(t.prevu), nombre(t.bonus) ? `dont ${nombre(t.bonus)} de bonus offert` : '')),
    ...annulees.map(t => ligne(t, 'Feuille annulée', t.updatedAt, nombre(t.prevu), t.motif_annulation || '')),
    ...departs.map(t => ligne(t, 'Départ (secours)', t.date_depart, nombre(t.charge), 'chargés')),
    ...retours.map(t => ligne(t, 'Retour (secours)', t.date_retour, nombre(t.ramene), `revenus · ${nombre(t.charge) - nombre(t.ramene)} livrés`)),
  ]);
  return section('tournees', 'Tournées', [
    { t: 'Action', k: 'action' }, { t: 'Feuille', k: 'feuille' }, { t: 'Chauffeur · véhicule', k: 'livreur' },
    { t: 'Clients', k: 'clients', type: 'nb' }, { t: 'Sachets', k: 'sachets', type: 'nb' }, { t: 'Détail', k: 'detail' },
  ], lignes);
}

// Sorties chauffeur réparties par la personne
async function sectionSorties(jour, id) {
  const lignes = await requete(`SELECT s.id, s.date_sortie, s.chauffeur, s.immatriculation, s.quantite, s.ramene, s.vendu,
      s.bonus, s.manque, s.date_repartition,
      (SELECT COUNT(*) FROM ventes v WHERE v.id_sortie = s.id) AS ventes,
      (SELECT COALESCE(SUM(v.montant), 0) FROM ventes v WHERE v.id_sortie = s.id) AS montant
    FROM sorties_chauffeur s WHERE s.id_user_repartition = :id AND DATE(s.date_repartition) = :jour
    ORDER BY s.date_repartition`, jour, id);
  return section('sorties', 'Sorties chauffeur réparties', [
    { t: 'Sortie du', k: 'date' }, { t: 'Chauffeur · véhicule', k: 'chauffeur' }, { t: 'Consommé', k: 'consomme', type: 'nb' },
    { t: 'Ventes', k: 'ventes', type: 'nb' }, { t: 'Vendu', k: 'vendu', type: 'nb' }, { t: 'Montant', k: 'montant', type: 'nb' },
    { t: 'Manque du chauffeur', k: 'manque', type: 'nb' },
  ], lignes.map(s => ({
    heure: s.date_repartition, date: jourFR(s.date_sortie),
    chauffeur: [s.chauffeur, s.immatriculation].filter(Boolean).join(' · '),
    consomme: nombre(s.quantite) - nombre(s.ramene), ventes: nombre(s.ventes),
    vendu: nombre(s.vendu) + nombre(s.bonus), montant: nombre(s.montant), manque: nombre(s.manque),
  })), 'Les ventes de la répartition sont aussi dans le tableau des ventes (origine « Sortie chauffeur », datées du jour de la sortie).');
}

// Saisies pour l'usine (en secours) : production, pertes, inventaires
async function sectionUsine(jour, id) {
  const [productions, pertes, inventaires] = await Promise.all([
    requete(`SELECT quantite, date_production, observation, createdAt FROM stock_sachet_entrees
      WHERE id_user = :id AND DATE(createdAt) = :jour AND (observation IS NULL OR observation NOT LIKE 'Restitution%')`, jour, id),
    requete(`SELECT quantite, motif, date_operation FROM mouvements_stock
      WHERE id_user = :id AND type = 'perte' AND DATE(date_operation) = :jour`, jour, id),
    requete(`SELECT stock_compte, stock_calcule, ecart, observation, createdAt FROM inventaires
      WHERE id_user = :id AND DATE(createdAt) = :jour`, jour, id),
  ]);
  const lignes = parHeure([
    ...productions.map(p => ({ heure: p.createdAt, action: 'Production', sachets: nombre(p.quantite),
      detail: `produite le ${jourFR(p.date_production)}${p.observation ? ` — ${p.observation}` : ''}` })),
    ...pertes.map(m => ({ heure: m.date_operation, action: nombre(m.quantite) > 0 ? 'Perte annulée' : 'Perte ou casse',
      sachets: Math.abs(nombre(m.quantite)), detail: m.motif || '' })),
    ...inventaires.map(i => ({ heure: i.createdAt, action: 'Inventaire', sachets: nombre(i.stock_compte),
      detail: `compté ${nombre(i.stock_compte)} · logiciel ${nombre(i.stock_calcule)} · écart ${nombre(i.ecart) > 0 ? '+' : ''}${nombre(i.ecart)}${i.observation ? ` — ${i.observation}` : ''}` })),
  ]);
  return section('usine', 'Saisies pour l’usine (secours)', [
    { t: 'Opération', k: 'action' }, { t: 'Sachets', k: 'sachets', type: 'nb' }, { t: 'Détail', k: 'detail' },
  ], lignes);
}

// Services de l'usine ouverts et fermetures confirmées par la personne
async function sectionServices(jour, id) {
  const [ouverts, fermes] = await Promise.all([
    requete(`SELECT s.ouvert_le, s.stock_debut, u.nom FROM services_usine s LEFT JOIN users u ON u.id = s.id_user
      WHERE s.id_user_ouverture = :id AND DATE(s.ouvert_le) = :jour`, jour, id),
    requete(`SELECT s.ferme_le, s.stock_fin, s.commentaire, u.nom FROM services_usine s LEFT JOIN users u ON u.id = s.id_user
      WHERE s.id_user_fermeture = :id AND DATE(s.ferme_le) = :jour`, jour, id),
  ]);
  const lignes = parHeure([
    ...ouverts.map(s => ({ heure: s.ouvert_le, action: 'Service ouvert', personne: s.nom || '?', detail: `stock de l’usine : ${nombre(s.stock_debut)}` })),
    ...fermes.map(s => ({ heure: s.ferme_le, action: 'Fermeture confirmée', personne: s.nom || '?',
      detail: `stock de l’usine : ${nombre(s.stock_fin)}${s.commentaire ? ` — ${s.commentaire}` : ''}` })),
  ]);
  return section('services', 'Services de l’usine', [
    { t: 'Action', k: 'action' }, { t: 'Personne de l’usine', k: 'personne' }, { t: 'Détail', k: 'detail' },
  ], lignes);
}

// Tickets créés par la personne
async function sectionTickets(jour, id) {
  const lignes = await requete(`SELECT t.id, t.createdAt, t.quantite, COALESCE(t.bonus, 0) AS bonus, t.nom_chauffeur,
      t.marque_voiture, t.statut, ${NOM_CLIENT} AS client
    FROM tickets t LEFT JOIN clients c ON c.id = t.id_client
    WHERE t.id_user = :id AND DATE(t.createdAt) = :jour ORDER BY t.createdAt`, jour, id);
  return section('ticketsCrees', 'Tickets créés', [
    { t: 'N°', k: 'numero' }, { t: 'Client', k: 'client' }, { t: 'Sachets', k: 'sachets', type: 'nb' },
    { t: 'Bonus', k: 'bonus', type: 'nb' }, { t: 'Personne envoyée (voiture)', k: 'personne' }, { t: 'État aujourd’hui', k: 'etat' },
  ], lignes.map(t => ({
    heure: t.createdAt, numero: t.id, client: t.client || '?', sachets: nombre(t.quantite), bonus: nombre(t.bonus) || null,
    personne: [t.nom_chauffeur, t.marque_voiture].filter(Boolean).join(' · '), etat: t.statut,
  })));
}

async function blocGestion(jour, idUser) {
  const sections = await Promise.all([
    sectionCommandes(jour, idUser), sectionDepenses(jour, idUser), sectionRevendeurs(jour, idUser),
    sectionEnvoisRefuses(jour, idUser), sectionRemisesRecues(jour, idUser), sectionTournees(jour, idUser),
    sectionSorties(jour, idUser), sectionTickets(jour, idUser), sectionServices(jour, idUser), sectionUsine(jour, idUser),
  ]);
  return {
    sections: sections.filter(x => x.lignes.length),
    vides: sections.filter(x => !x.lignes.length).map(x => x.titre),
    nbOperations: sections.reduce((t, x) => t + x.lignes.length, 0),
  };
}

// ═══ Revendeur (F4) : sa journée ══════════════════════════════════════════════════════════════════════════
// Ses ventes et versements viennent du téléphone (ventes_tmp / paiements_tmp, clients_tmp) : ce sont eux qu'on lit,
// validés ou non (à la clôture, ils sont recopiés dans les tables officielles à son nom : on ne les compte pas deux fois).
const ETAT_JOURNEE = { ouverte: 'Ouverte (pas clôturée)', cloturee: 'Clôturée, retour du soir pas encore fait', controlee: 'Retour du soir fait' };
const ETAT_CHARGEMENT = { demandee: 'Demandée (à valider)', validee: 'Validée (à charger)', chargee: 'Chargée', annulee: 'Annulée' };
const ACTION_COMMANDE = { prise: 'Prise en charge', renoncee: 'Abandonnée par le revendeur', liberee: 'Libérée par le bureau', livree: 'Livrée' };
const NOM_CLIENT_TMP = "TRIM(CONCAT(COALESCE(ct.nom, ''), ' ', COALESCE(ct.prenom, '')))";

async function blocRevendeur(jour, id) {
  const [journee] = await requete(`SELECT j.id, j.statut, j.cloture_par, j.date_cloture, j.commentaire_cloture, u.nom AS cloture_par_nom
    FROM journees_revendeur j LEFT JOIN users u ON u.id = j.id_user_cloture
    WHERE j.id_user = :id AND j.date_journee = :jour`, jour, id);

  const [chargements, ventesTel, versementsTel, commandes, refus, retours, c] = await Promise.all([
    journee ? requete(`SELECT ch.*, b.code AS bon, uv.nom AS valide_par, uc.nom AS charge_par, ua.nom AS annule_par
      FROM chargements_revendeur ch LEFT JOIN bons_enlevement b ON b.id = ch.id_bon
      LEFT JOIN users uv ON uv.id = ch.id_user_validation LEFT JOIN users uc ON uc.id = ch.id_user_chargement
      LEFT JOIN users ua ON ua.id = ch.id_user_annulation
      WHERE ch.id_journee = ${Number(journee.id)} ORDER BY ch.id`, jour, id) : [],
    requete(`SELECT vt.id, vt.createdAt, vt.type_vente, vt.quantite, vt.prix_unitaire, vt.montant, vt.type_paiement,
        vt.is_sync, vt.id_commande, ${NOM_CLIENT_TMP} AS client,
        (SELECT COALESCE(SUM(p.montant), 0) FROM paiements_tmp p WHERE p.id_vente = vt.id AND p.date = :jour) AS paye_jour,
        (SELECT COALESCE(SUM(p.montant), 0) FROM paiements_tmp p WHERE p.id_vente = vt.id) AS paye_total
      FROM ventes_tmp vt LEFT JOIN clients_tmp ct ON ct.id = vt.id_client
      WHERE vt.user = :id AND vt.date_vente = :jour ORDER BY vt.createdAt, vt.id`, jour, id),
    requete(`SELECT p.id, p.createdAt, p.montant, p.is_sync, vt.date_vente, vt.id AS id_vente, ${NOM_CLIENT_TMP} AS client
      FROM paiements_tmp p JOIN ventes_tmp vt ON vt.id = p.id_vente LEFT JOIN clients_tmp ct ON ct.id = vt.id_client
      WHERE vt.user = :id AND p.date = :jour AND p.montant <> 0 ORDER BY p.createdAt, p.id`, jour, id),
    requete(`SELECT cp.id_commande, cp.action, cp.quantite, cp.motif, cp.date_action, cp.anomalie, u.nom AS par,
        ${NOM_CLIENT} AS client
      FROM commande_prises cp JOIN commandes co ON co.id = cp.id_commande LEFT JOIN clients c ON c.id = co.id_client
      LEFT JOIN users u ON u.id = cp.id_user
      WHERE cp.id_revendeur = :id AND DATE(cp.date_action) = :jour ORDER BY cp.date_action`, jour, id),
    requete(`SELECT e.type, e.statut, e.motif, e.motif_decision, e.nb_envois, e.premier_envoi, e.decide_le, u.nom AS decide_par
      FROM envois_refuses e LEFT JOIN users u ON u.id = e.decide_par
      WHERE e.id_revendeur = :id AND DATE(e.premier_envoi) = :jour ORDER BY e.premier_envoi`, jour, id),
    journee ? requete(`SELECT r.*, u.nom AS par FROM retours_revendeur r LEFT JOIN users u ON u.id = r.id_user
      WHERE r.id_journee = ${Number(journee.id)}`, jour, id) : [],
    caisse(jour, id),
  ]);

  const charges = chargements.filter(x => x.statut === 'chargee');
  const ventesListe = ventesTel.map(v => {
    const montant = nombre(v.montant);
    return {
      id: v.id, heure: v.createdAt, client: v.client || '?', quantite: nombre(v.quantite), prix: nombre(v.prix_unitaire),
      montant, payeJour: nombre(v.paye_jour), reste: arrondi(Math.max(0, montant - nombre(v.paye_total))),
      commande: v.id_commande || null, validee: !!v.is_sync,
    };
  });
  const versementsListe = versementsTel.map(p => ({
    id: p.id, heure: p.createdAt, montant: nombre(p.montant), client: p.client || '?', idVente: p.id_vente,
    dateVente: p.date_vente, ancienne: String(p.date_vente).slice(0, 10) < jour, validee: !!p.is_sync,
  }));
  const somme = (l, k) => arrondi(l.reduce((t, x) => t + x[k], 0));
  const retour = retours[0] || null;

  return {
    journee: journee ? {
      statut: ETAT_JOURNEE[journee.statut] || journee.statut, statutBrut: journee.statut,
      secours: journee.cloture_par === 'gestionnaire', clotureLe: journee.date_cloture, cloturePar: journee.cloture_par_nom,
      commentaire: journee.commentaire_cloture || '',
    } : null,
    chargements: chargements.map(x => ({
      demandeLe: x.createdAt, demande: nombre(x.quantite_demandee), source: x.source_demande === 'web' ? 'saisie par le bureau' : 'téléphone',
      valide: x.date_validation ? nombre(x.quantite) : null, bonus: nombre(x.bonus), valideLe: x.date_validation, validePar: x.valide_par,
      bon: x.bon ? formaterCode(x.bon) : null, chargeLe: x.date_chargement, chargePar: x.charge_par,
      etat: ETAT_CHARGEMENT[x.statut] || x.statut, motifAnnulation: x.statut === 'annulee' ? (x.motif_annulation || '') : '',
    })),
    ventesRev: {
      liste: ventesListe,
      totaux: {
        nombre: ventesListe.length, quantite: somme(ventesListe, 'quantite'), montant: somme(ventesListe, 'montant'),
        payeJour: somme(ventesListe, 'payeJour'), reste: somme(ventesListe, 'reste'),
        commandes: ventesListe.filter(v => v.commande).length, enAttente: ventesListe.filter(v => !v.validee).length,
      },
    },
    versementsRev: {
      liste: versementsListe,
      totaux: {
        nombre: versementsListe.length, total: somme(versementsListe, 'montant'),
        jour: somme(versementsListe.filter(p => !p.ancienne), 'montant'), anciennes: somme(versementsListe.filter(p => p.ancienne), 'montant'),
      },
    },
    totauxJournee: {
      charge: charges.reduce((t, x) => t + nombre(x.quantite), 0), bonus: charges.reduce((t, x) => t + nombre(x.bonus), 0),
      nbChargements: charges.length,
    },
    commandesRev: commandes.map(x => ({
      heure: x.date_action, action: ACTION_COMMANDE[x.action] || x.action, numero: x.id_commande, client: x.client || '?',
      quantite: x.quantite === null ? null : nombre(x.quantite), detail: [x.action === 'liberee' && x.par ? `par ${x.par}` : '', x.motif || '',
        x.anomalie ? 'à vérifier (livrée après sa libération)' : ''].filter(Boolean).join(' — '),
    })),
    refus: refus.map(e => ({
      heure: e.premier_envoi, type: e.type === 'vente' ? 'Vente' : 'Versement', motif: e.motif || '', envois: nombre(e.nb_envois),
      decision: e.statut === 'acceptee' ? 'Acceptée (forcée)' : e.statut === 'rejetee' ? 'Rejetée' : 'En attente du gestionnaire',
      decidePar: e.decide_par || '', motifDecision: e.motif_decision || '',
    })),
    retour: retour ? {
      le: retour.createdAt, par: retour.par || '?', charge: nombre(retour.charge), bonusCharge: nombre(retour.bonus_charge),
      vendu: nombre(retour.vendu), ramene: nombre(retour.ramene), bonusRamene: nombre(retour.bonus_ramene),
      bonusCorrect: !!retour.bonus_correct, manqueBonus: nombre(retour.manque_bonus), manqueSachets: nombre(retour.manque_sachets),
      surplus: nombre(retour.surplus), dette: nombre(retour.dette), anomalie: !!retour.anomalie, commentaire: retour.commentaire || '',
    } : null,
    caisse: c,
  };
}

// Personnes qui ont un rapport (actives d'abord, puis désactivées)
function personnes() {
  return User.findAll({
    where: { profil: PROFILS }, attributes: ['id', 'nom', 'login', 'profil', 'isActive'],
    order: [['isActive', 'DESC'], ['nom', 'ASC']],
  });
}

// Rapport d'une personne pour un jour. null si la personne n'existe pas ou n'a pas de rapport.
async function rapport({ idUser, jour }) {
  if (!estDate(jour)) return null;
  const user = await User.findByPk(idUser, { attributes: ['id', 'nom', 'login', 'profil', 'isActive'] });
  if (!user || !PROFILS.includes(user.profil)) return null;
  if (user.profil === 'revendeur') {
    const [cx, rev] = await Promise.all([connexions(jour, user.id), blocRevendeur(jour, user.id)]);
    return { user, jour, connexions: cx, revendeur: rev, caisse: rev.caisse };
  }
  const [cx, bloc, gestion] = await Promise.all([
    connexions(jour, user.id), blocCaisse(jour, user.id),
    user.profil === 'gestionnaire' ? blocGestion(jour, user.id) : null,
  ]);
  return { user, jour, connexions: cx, ...bloc, gestion, revendeur: null };
}

module.exports = { PROFILS, rapport, personnes, estDate };
