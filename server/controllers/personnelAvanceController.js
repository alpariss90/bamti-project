const db = require('../models');
const { Personnel, MontantPersonnel, PersonnelAvance, Salaire } = db;
const releveSalaire = require('../services/releveSalaire');

const TYPES_AVANCE = ['credit', 'gratification', 'retenue', 'jours_non_payes'];

//  Fonction utilitaire pour message + redirection
function redirectWithMessage(req, res, msg, type = 'success', path = '/personnel_avance/index') {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

//  Liste des avances
exports.list = async (req, res) => {
  try {
    
    const avances = await PersonnelAvance.findAll({
      include: [{ model: Personnel, as: 'personnel', attributes: ['nom', 'prenom'] }],
      order: [['annee', 'DESC'], ['mois', 'DESC']]
    });

    const personnels = await Personnel.findAll({
      where: { etat: true },
      attributes: ['id', 'nom', 'prenom'],
      order: [['nom', 'ASC']]
    });

    // Relevés de salaire du mois choisi (bloc « Relevés du mois »)
    let releves = { periode: null, releves: [], genere: false };
    let erreurReleve = null;
    try {
      releves = await releveSalaire.relevesDuMois({ mois: req.query.mois_releve, annee: req.query.annee_releve });
    } catch (e) {
      if (!(e instanceof releveSalaire.ErreurReleveSalaire)) throw e;
      erreurReleve = e.message;
      releves = await releveSalaire.relevesDuMois();
    }

    res.render('personnel_avance/index', { 
      avances, 
      personnels,          
      releves,
      erreurReleve,
      moisFr: releveSalaire.MOIS_FR,
      message: req.flash('message')[0] || null, 
      pageTitle: 'Gestion des avances du personnel' 
    });
  } catch (err) {
    console.error('Erreur chargement avances :', err);
    return redirectWithMessage(req, res, 'Erreur lors du chargement des avances.', 'danger');
  }
};


//  Création d’une avance du personnel + enregistrement dans la table salaires
// Créer une avance
exports.create = async (req, res) => {
  try {
    let { id_personnel, mois, annee, observation, montant, type, jour } = req.body;

    if (!id_personnel || !mois || !annee || !observation || !montant || !type || !jour) {
      return redirectWithMessage(req, res, 'Tous les champs sont obligatoires.', 'danger');
    }

    if (!TYPES_AVANCE.includes(type)) {
      return redirectWithMessage(req, res, 'Type d’avance invalide.', 'danger');
    }

    montant = parseFloat(montant);
    if (isNaN(montant) || montant === 0) {
      return redirectWithMessage(req, res, 'Le montant doit être différent de zéro.', 'danger');
    }
    const personnel = await Personnel.findByPk(id_personnel);

    if (!personnel) {
      return redirectWithMessage(req, res, 'Personnel introuvable.', 'danger');
    }
     if (!personnel.etat) {
      return redirectWithMessage(req, res, 'Impossible de créer une avance pour un personnel inactif.', 'warning');
    }

    // Une fois le salaire du mois généré, une nouvelle avance ne serait jamais prise en compte
    const salaireDejaEffectue = await Salaire.count({ where: { mois, annee } });
    if (salaireDejaEffectue > 0) {
      return redirectWithMessage(
        req,
        res,
        `Le salaire de ${String(mois).padStart(2, '0')}/${annee} a déjà été effectué : impossible d’ajouter un crédit ou une gratification pour ce mois.`,
        'danger'
      );
    }

    // Déterminer le montant final selon le type : seule la gratification est positive
    const montantFinal = type === 'gratification' ? Math.abs(montant) : -Math.abs(montant);

    // Créer l'avance
    await PersonnelAvance.create({ id_personnel, mois, annee, observation, montant: montantFinal, type, jour });

    // Récupérer le salaire de base du personnel
    const montant_salaire = personnel.salaire || 0; // si pas défini, mettre 0

    // Enregistrement automatique dans la table Salaires
    // await Salaire.create({
    //   id_personnel,
    //   mois,
    //   annee,
    //   montant_credit: type === 'credit' ? Math.abs(montant) : 0,
    //   montant_gratification: type === 'gratification' ? Math.abs(montant) : 0,
    //   montant_salaire // <- prend le salaire depuis Personnel
    // });

    return redirectWithMessage(req, res, 'Avance enregistrée avec succès .', 'success');

  } catch (err) {
    console.error('Erreur lors de la création de l’avance :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la création de l’avance.', 'danger');
  }
};

// ── Relevé de salaire du mois (impression A5) ─────────────────────────────────────
// GET /personnel_avance/releve/:id?mois=&annee= : un agent ; GET /personnel_avance/releves?mois=&annee= : tous
async function imprimerReleves(req, res, idPersonnel) {
  try {
    const r = await releveSalaire.relevesDuMois({ mois: req.query.mois, annee: req.query.annee, idPersonnel });
    if (!r.releves.length) return redirectWithMessage(req, res, 'Aucun agent pour ce mois.', 'warning');
    return res.render('personnel_avance/releve', { ...r, moisFr: releveSalaire.MOIS_FR });
  } catch (err) {
    if (err instanceof releveSalaire.ErreurReleveSalaire) return redirectWithMessage(req, res, err.message, 'danger');
    console.error('Erreur relevé de salaire :', err);
    return redirectWithMessage(req, res, 'Erreur lors de la préparation du relevé de salaire.', 'danger');
  }
}

exports.releve = (req, res) => imprimerReleves(req, res, req.params.id);
exports.releves = (req, res) => imprimerReleves(req, res, null);
