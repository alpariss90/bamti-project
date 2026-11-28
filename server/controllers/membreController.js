// Membres de la famille : chacun reçoit sa carte famille (admin seulement, droit 'membres')
const db = require('../models');
const cartes = require('../services/cartes');
const comptes = require('../services/carteComptes');
const operations = require('../services/carteOperations');
const stats = require('../services/statsFamille');

const { MembreFamille, User, sequelize } = db;

function redirectWithMessage(req, res, msg, type = 'success', path = '/membres/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

// ── GET /membres/index ─────────────────────────────────────────────────────────
exports.list = async (req, res) => {
  try {
    const [membres, numeros] = await Promise.all([
      MembreFamille.findAll({ order: [['actif', 'DESC'], ['nom', 'ASC'], ['prenom', 'ASC']] }),
      cartes.numerosActifs('famille'),
    ]);
    // Étape 4 F3 : situation de chaque membre actif (pris / reste par période) et auteur des plafonds
    const situations = {};
    const exceptions = {};
    for (const m of membres.filter(x => x.actif)) {
      const d = await comptes.disponibleFamille(m.id);
      situations[m.id] = { ...d, raison: d.sansPlafond || d.autorise === 0 ? comptes.raisonRefus(d, 1) : null };
      // Étape 4 F5 : historique des exceptions (pour la fenêtre « Exceptions »)
      exceptions[m.id] = (await operations.exceptionsDuMembre(m.id)).map(e => ({
        id: e.mouvement.id, quantite: e.mouvement.quantite, motif: e.mouvement.motif, par: e.auteur,
        date: new Date(e.mouvement.date_operation).toLocaleString('fr-FR', { timeZone: 'Africa/Niamey', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        annulee: e.annulee ? `annulée${e.annulee.par ? ` par ${e.annulee.par}` : ''} : ${e.annulee.motif}` : null,
      }));
    }
    const idsAuteurs = [...new Set(membres.map(m => m.plafonds_modifies_par).filter(Boolean))];
    const auteurs = idsAuteurs.length
      ? Object.fromEntries((await User.findAll({ where: { id: idsAuteurs }, attributes: ['id', 'nom', 'login'] })).map(u => [u.id, u.nom || u.login]))
      : {};
    res.render('membres/index', {
      pageTitle: 'Membres de la famille',
      membres,
      numeros,
      situations,
      exceptions,
      auteurs,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Membres] list :', err);
    return redirectWithMessage(req, res, 'Erreur lors du chargement des membres.', 'danger', '/dashboard/index');
  }
};

// ── POST /membres/createOrUpdate ───────────────────────────────────────────────
exports.createOrUpdate = async (req, res) => {
  const id = Number(req.body.id) || null;
  const nom = String(req.body.nom || '').trim();
  const prenom = String(req.body.prenom || '').trim() || null;
  const telephone = String(req.body.telephone || '').trim() || null;
  if (!nom) return redirectWithMessage(req, res, 'Le nom du membre est obligatoire.', 'danger');

  try {
    if (id) {
      const membre = await MembreFamille.findByPk(id);
      if (!membre) return redirectWithMessage(req, res, 'Membre introuvable.', 'danger');
      await membre.update({ nom, prenom, telephone });
      return redirectWithMessage(req, res, 'Membre modifié. Réimprimez sa carte si le nom a changé.', 'warning');
    }
    await MembreFamille.create({ nom, prenom, telephone });
    return redirectWithMessage(req, res, 'Membre ajouté. Vous pouvez imprimer sa carte.');
  } catch (err) {
    console.error('[Membres] createOrUpdate :', err);
    return redirectWithMessage(req, res, 'Erreur lors de l’enregistrement du membre.', 'danger');
  }
};

// ── POST /membres/activer/:id : désactiver (sa carte aussi) ou réactiver ───────
exports.basculerActif = async (req, res) => {
  try {
    const message = await sequelize.transaction(async t => {
      const membre = await MembreFamille.findByPk(Number(req.params.id) || 0, { transaction: t, lock: t.LOCK.UPDATE });
      if (!membre) throw new cartes.ErreurCarte('Membre introuvable.');
      if (membre.actif) {
        await membre.update({ actif: false }, { transaction: t });
        const carte = await cartes.desactiverCarte({ type: 'famille', idTitulaire: membre.id, motif: 'Membre désactivé', transaction: t });
        return `${cartes.nomComplet(membre)} désactivé${carte ? ` ; sa carte n° ${carte.numero} ne fonctionne plus` : ''}.`;
      }
      await membre.update({ actif: true }, { transaction: t });
      return `${cartes.nomComplet(membre)} réactivé : imprimez-lui une nouvelle carte.`;
    });
    return redirectWithMessage(req, res, message, 'success');
  } catch (err) {
    if (err instanceof cartes.ErreurCarte) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('[Membres] basculerActif :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la modification du membre.', 'danger');
  }
};


// ── POST /membres/plafonds/:id : plafond_jour, plafond_semaine, plafond_mois (Étape 4, fonctionnalité 3) ──
// Admin seul (droit « membres »). Vide = pas de plafond sur la période ; entiers ≥ 1 ; jour ≤ semaine ≤ mois.
// Effet immédiat sur la période en cours (ce qui a déjà été pris reste compté).
function lirePlafond(valeur, nom) {
  const t = String(valeur ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1) throw new cartes.ErreurCarte(`Le plafond ${nom} doit être un nombre entier de sachets (au moins 1), ou vide.`);
  return n;
}

function verifierCoherence(p) {
  const NOMS = { jour: 'du jour', semaine: 'de la semaine', mois: 'du mois' };
  const ordre = ['jour', 'semaine', 'mois'].filter(k => p[k] !== null);
  for (let i = 1; i < ordre.length; i++) {
    const avant = ordre[i - 1];
    const apres = ordre[i];
    if (p[apres] < p[avant]) {
      throw new cartes.ErreurCarte(`Le plafond ${NOMS[apres]} (${p[apres]}) ne peut pas être plus petit que le plafond ${NOMS[avant]} (${p[avant]}).`);
    }
  }
}

exports.plafonds = async (req, res) => {
  try {
    const membre = await MembreFamille.findByPk(Number(req.params.id) || 0);
    if (!membre) return redirectWithMessage(req, res, 'Membre introuvable.', 'danger');
    const p = {
      jour: lirePlafond(req.body.plafond_jour, 'du jour'),
      semaine: lirePlafond(req.body.plafond_semaine, 'de la semaine'),
      mois: lirePlafond(req.body.plafond_mois, 'du mois'),
    };
    verifierCoherence(p);
    await membre.update({
      plafond_jour: p.jour, plafond_semaine: p.semaine, plafond_mois: p.mois,
      plafonds_modifies_le: new Date(), plafonds_modifies_par: req.session.user.id,
    });
    const aucun = p.jour === null && p.semaine === null && p.mois === null;
    return redirectWithMessage(req, res, aucun
      ? `Plafonds de ${cartes.nomComplet(membre)} retirés : sa carte est refusée à la caisse tant qu'ils ne sont pas réglés.`
      : `Plafonds de ${cartes.nomComplet(membre)} enregistrés (effet immédiat).`, aucun ? 'warning' : 'success');
  } catch (err) {
    if (err instanceof cartes.ErreurCarte) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('[Membres] plafonds :', err);
    return redirectWithMessage(req, res, 'Erreur lors de l’enregistrement des plafonds.', 'danger');
  }
};

// ── Exceptions (Étape 4, fonctionnalité 5) : admin seul ───────────────────────────
// POST /membres/exception/:id : quantite, motif → quantité en plus pour les périodes en cours
exports.accorderException = async (req, res) => {
  try {
    const membre = await MembreFamille.findByPk(Number(req.params.id) || 0);
    if (!membre) return redirectWithMessage(req, res, 'Membre introuvable.', 'danger');
    await comptes.accorderException({ id_membre: membre.id, quantite: req.body.quantite, motif: req.body.motif, id_user: req.session.user.id });
    return redirectWithMessage(req, res, `Exception de ${Number(req.body.quantite)} sachet(s) accordée à ${cartes.nomComplet(membre)} (aujourd'hui, cette semaine, ce mois).`);
  } catch (err) {
    if (err instanceof comptes.ErreurCompte) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('[Membres] accorderException :', err);
    return redirectWithMessage(req, res, 'Erreur lors de l’exception.', 'danger');
  }
};

// POST /membres/exception/annuler/:mouvement : motif
exports.annulerException = async (req, res) => {
  try {
    await operations.annulerException({ id_mouvement: req.params.mouvement, motif: req.body.motif, id_user: req.session.user.id });
    return redirectWithMessage(req, res, 'Exception annulée.');
  } catch (err) {
    if (err instanceof comptes.ErreurCompte || err instanceof operations.ErreurOperation) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('[Membres] annulerException :', err);
    return redirectWithMessage(req, res, 'Erreur lors de l’annulation de l’exception.', 'danger');
  }
};

// ── Statistiques de la famille (Étape 4, fonctionnalité 6) : admin seul ─────────────
// GET /membres/statistiques?periode=jour|semaine|mois|mois_dernier|libre&du=&au=
function lirePeriodeOuDefaut(req) {
  try {
    return { periode: stats.lirePeriode(req.query), erreur: null };
  } catch (err) {
    if (!(err instanceof stats.ErreurStats)) throw err;
    return { periode: stats.lirePeriode({ periode: 'mois' }), erreur: err.message };
  }
}

const requetePeriode = p => (p.choix === 'libre' ? `periode=libre&du=${p.debut}&au=${p.fin}` : `periode=${p.choix}`);

exports.statistiques = async (req, res) => {
  try {
    const { periode, erreur } = lirePeriodeOuDefaut(req);
    const donnees = await stats.tableau(periode);
    res.render('membres/statistiques', {
      pageTitle: 'Statistiques famille',
      ...donnees,
      choix: stats.CHOIX,
      requete: requetePeriode(periode),
      erreur,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    console.error('[Membres] statistiques :', err);
    return redirectWithMessage(req, res, 'Erreur lors du calcul des statistiques.', 'danger');
  }
};

// GET /membres/statistiques/:id (même période) : bons et exceptions du membre
exports.statistiquesMembre = async (req, res) => {
  try {
    const { periode, erreur } = lirePeriodeOuDefaut(req);
    const donnees = await stats.detail(req.params.id, periode);
    res.render('membres/statistiques_membre', {
      pageTitle: 'Statistiques famille',
      ...donnees,
      formaterCode: require('../services/stockEau').formaterCode,
      choix: stats.CHOIX,
      requete: requetePeriode(periode),
      erreur,
      message: req.flash('message')[0] || null,
    });
  } catch (err) {
    if (err instanceof stats.ErreurStats) return redirectWithMessage(req, res, err.message, 'danger', '/membres/statistiques');
    console.error('[Membres] statistiquesMembre :', err);
    return redirectWithMessage(req, res, 'Erreur lors du calcul des statistiques.', 'danger', '/membres/statistiques');
  }
};
