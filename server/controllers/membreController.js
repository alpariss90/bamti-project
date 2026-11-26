// Membres de la famille : chacun reçoit sa carte famille (admin seulement, droit 'membres')
const db = require('../models');
const cartes = require('../services/cartes');

const { MembreFamille, sequelize } = db;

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
    res.render('membres/index', {
      pageTitle: 'Membres de la famille',
      membres,
      numeros,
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
