// API de l'application de scan — revendeurs (Étape 2, fonctionnalité 2) : liste du jour, chargement par le numéro
// du bon, retour du soir. EN LIGNE OBLIGATOIRE (pas d'envoi groupé hors ligne : ces opérations créent la dette et
// ferment la journée). Mêmes règles que la page web « Revendeurs du jour » : services/journeeRevendeur.js.
// Droits : liste = scan.consulter (usine, gestionnaire) ; charger / retour = usine seule.
const db = require('../models');
const jr = require('../services/journeeRevendeur');
const stockEau = require('../services/stockEau');
const { aujourdhui } = require('../services/rapport/periode');

const { User, JourneeRevendeur, ChargementRevendeur, BonEnlevement, CaisseJournee, CaisseRemise, CaisseRemiseLigne } = db;

function repondreErreur(res, err, contexte) {
  if (err instanceof jr.ErreurJournee || err instanceof stockEau.ErreurStock) {
    return res.status(400).json({ success: false, message: err.message });
  }
  console.error(`[Scan revendeurs] ${contexte} :`, err);
  return res.status(500).json({ success: false, message: 'Erreur serveur.' });
}

const nom = j => (j && j.revendeur ? j.revendeur.nom : '?');

// ── GET /api/scan/revendeurs : à charger, chargés, retours à faire ────────────────
exports.liste = async (_req, res) => {
  try {
    const jour = aujourdhui();
    const [aCharger, journeesDuJour, retours] = await Promise.all([
      ChargementRevendeur.findAll({
        where: { statut: 'validee' },
        include: [
          { model: JourneeRevendeur, as: 'journee', where: { date_journee: jour, statut: 'ouverte' }, include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] },
          { model: BonEnlevement, as: 'bon', attributes: ['code'] },
        ],
        order: [['date_validation', 'ASC']],
      }),
      JourneeRevendeur.findAll({
        where: { date_journee: jour, statut: 'ouverte' },
        include: [
          { model: User, as: 'revendeur', attributes: ['id', 'nom'] },
          { model: ChargementRevendeur, as: 'chargements', where: { statut: 'chargee' }, attributes: ['id'] },
        ],
      }),
      JourneeRevendeur.findAll({
        where: { statut: 'cloturee' },
        include: [{ model: User, as: 'revendeur', attributes: ['nom'] }],
        order: [['date_journee', 'ASC']],
      }),
    ]);

    const charges = [];
    for (const j of journeesDuJour) {
      const e = await jr.etat(j.id_user, jour);
      charges.push({ id_journee: j.id, revendeur: nom(j), charge: e.charge, bonus: e.bonus, vendu: e.vendu, reste_a_vendre: e.resteAVendre });
    }

    return res.json({
      success: true,
      date: jour,
      a_charger: aCharger.map(c => ({
        id_chargement: c.id,
        revendeur: nom(c.journee),
        quantite: c.quantite,
        bonus: c.bonus,
        total: c.quantite + c.bonus,
        code: c.bon ? c.bon.code : null,
        code_affiche: c.bon ? stockEau.formaterCode(c.bon.code) : null,
      })),
      charges,
      retours_a_faire: retours.map(j => ({
        id_journee: j.id, revendeur: nom(j), date: j.date_journee, cloture_par: j.cloture_par,
      })),
    });
  } catch (err) {
    return repondreErreur(res, err, 'liste');
  }
};

// ── POST /api/scan/revendeurs/charger : code (numéro du bon scanné) ───────────────
// Chargement en totalité, sans modifier les quantités ; le stock sort.
exports.charger = async (req, res) => {
  try {
    const code = req.body && req.body.code;
    if (!code) return res.status(400).json({ success: false, message: 'Scannez ou tapez le numéro du bon.' });
    const c = await jr.charger({ code, id_user: req.scanUser.id });
    const journee = await JourneeRevendeur.findByPk(c.id_journee, { include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] });
    return res.json({
      success: true,
      message: `Chargement validé pour ${nom(journee)} : ${c.quantite + c.bonus} sachets (${c.quantite} + ${c.bonus} de bonus).`,
      data: { revendeur: nom(journee), quantite: c.quantite, bonus: c.bonus, total: c.quantite + c.bonus, statut: c.statut },
    });
  } catch (err) {
    return repondreErreur(res, err, 'charger');
  }
};

// Journée clôturée, prête pour le retour du soir (sinon message clair)
async function journeePourRetour(id) {
  const journee = await JourneeRevendeur.findByPk(Number(id) || 0, { include: [{ model: User, as: 'revendeur', attributes: ['nom'] }] });
  if (!journee) throw new jr.ErreurJournee('Journée introuvable.');
  if (journee.statut === 'ouverte') throw new jr.ErreurJournee('Le revendeur n’a pas encore clôturé sa journée : le retour n’est pas encore possible.');
  if (journee.statut === 'controlee') throw new jr.ErreurJournee('Le retour de cette journée a déjà été enregistré.');
  return journee;
}

// ── GET /api/scan/revendeurs/retour/:journee : chiffres du retour (rien de prérempli) ─
exports.preparerRetour = async (req, res) => {
  try {
    const journee = await journeePourRetour(req.params.journee);
    const e = await jr.etat(journee.id_user, journee.date_journee);
    let encaisse = 0;
    let remise = null;
    if (journee.id_caisse_journee) {
      const caisseJournee = await CaisseJournee.findByPk(journee.id_caisse_journee);
      encaisse = caisseJournee ? Number(caisseJournee.montant_encaisse) : 0;
      const ligne = await CaisseRemiseLigne.findOne({
        where: { id_journee: journee.id_caisse_journee },
        include: [{ model: CaisseRemise, as: 'remise', include: [{ model: User, as: 'destinataire', attributes: ['nom'] }] }],
        order: [['id', 'DESC']],
      });
      if (ligne) remise = { statut: ligne.remise.statut, destinataire: ligne.remise.destinataire ? ligne.remise.destinataire.nom : '', montant: Number(ligne.montant_remis) };
    }
    return res.json({
      success: true,
      data: {
        id_journee: journee.id,
        revendeur: nom(journee),
        date: journee.date_journee,
        cloture_par: journee.cloture_par,
        charge: e.charge,
        bonus: e.bonus,
        vendu: e.vendu,
        doit_ramener: Math.max(e.charge - e.vendu, 0),
        encaisse,
        remise,
      },
    });
  } catch (err) {
    return repondreErreur(res, err, 'preparerRetour');
  }
};

// ── POST /api/scan/revendeurs/retour/:journee : ramene, bonus_ramene, bonus ('correct' | 'manque'), manque_bonus, commentaire
exports.enregistrerRetour = async (req, res) => {
  try {
    const corps = req.body || {};
    const r = await jr.enregistrerRetour({
      id_journee: req.params.journee,
      ramene: corps.ramene,
      bonus_ramene: corps.bonus_ramene,
      bonus_correct: corps.bonus === 'correct' || corps.bonus_correct === true,
      manque_bonus: corps.manque_bonus,
      commentaire: corps.commentaire,
      id_user: req.scanUser.id,
    });
    const morceaux = [`Retour enregistré : ${r.ramene} sachets + ${r.bonus_ramene} de bonus remis en stock.`];
    if (r.dette > 0) morceaux.push(`Dette du revendeur : ${r.dette} sachet(s).`);
    if (r.anomalie) morceaux.push(`Anomalie à vérifier : ${r.surplus} sachet(s) de plus que prévu.`);
    return res.json({
      success: true,
      message: morceaux.join(' '),
      data: {
        ramene: r.ramene, bonus_ramene: r.bonus_ramene, manque_sachets: r.manque_sachets, manque_bonus: r.manque_bonus,
        dette: r.dette, surplus: r.surplus, anomalie: r.anomalie,
      },
    });
  } catch (err) {
    return repondreErreur(res, err, 'enregistrerRetour');
  }
};
