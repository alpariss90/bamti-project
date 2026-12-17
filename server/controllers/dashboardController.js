const tableauBord = require("../services/tableauBord");

/**
 * Redirection avec message flash
 */
function redirectWithMessage(
  req,
  res,
  msg,
  type = "success",
  path = "/",
) {
  req.flash('message', { text: msg, type });
  return res.redirect(path);
}

// Tableau de bord du patron (profil visualisation). Tous les chiffres viennent de services/tableauBord.js
// (refonte F1 à F4, 2026-12-10) : plus aucune vue MySQL (situation_general, situation_detail_vente…).
exports.index = async (req, res) => {
  try {
    // Période choisie (mois en cours par défaut ou si l'URL est invalide)
    const periode = tableauBord.periode(req.params.mois, req.params.annee);

    const [depuisLeDebut, surLaPeriode, annees, meilleurMois, graphiques, topClients, depensesParCategorie, attention, stock, revendeursCaisse, commandesTourneesCartes] =
      await Promise.all([
        tableauBord.depuisLeDebut(),
        tableauBord.surLaPeriode(periode),
        tableauBord.anneesDisponibles(),
        tableauBord.meilleurMois(),
        tableauBord.graphiques(periode),
        tableauBord.topClients(periode),
        tableauBord.depensesParCategorie(periode),
        tableauBord.pointsAttention(periode),
        tableauBord.stockEauEtBons(periode),
        tableauBord.revendeursEtCaisse(periode),
        tableauBord.commandesTourneesCartes(periode),
      ]);

    // Points d'attention en haut de page (F6) : tirés des chiffres ci-dessus
    const pointsHaut = tableauBord.pointsAttentionHaut({
      attention, stock, revendeursCaisse, commandesTourneesCartes, libellePeriode: tableauBord.libellePeriode(periode),
    });

    res.render("dashboard/index", {
      pageTitle: "Tableau de Bord Direction",
      // « Depuis le début », « Sur la période », sélecteur de période (F1)
      depuisLeDebut,
      surLaPeriode,
      annees,
      nomsMois: tableauBord.NOMS_MOIS,
      meilleurMois,
      yr: periode.annee,
      mnt: periode.mois,
      // Graphiques, tableaux et points d'attention (F2)
      graphiques,
      topClients,
      depensesParCategorie,
      attention,
      // Stock d'eau et bons (F3)
      stock,
      // Revendeurs et caisse (F4)
      revendeursCaisse,
      // Commandes, réservations, tournées et cartes (F5)
      commandesTourneesCartes,
      // Points d'attention en haut de page, impression (F6)
      pointsHaut,
      imprimeLe: new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Niamey", dateStyle: "long", timeStyle: "short" }).format(new Date()),
      user: req.session.user || null,
      message: req.flash("message")[0] || null,
    });
  } catch (err) {
    console.error("❌ Erreur lors du chargement du tableau de bord direction :", err);
    return redirectWithMessage(req, res, "Erreur lors du chargement du tableau de bord direction.", "danger", "/");
  }
};

// Détail d'un bloc pour la modale (refonte F1) : JSON { titre, sousTitre, totaux, liste } ; lecture seule
exports.detail = async (req, res) => {
  try {
    const periode = tableauBord.periode(req.params.mois, req.params.annee);
    const detail = await tableauBord.detail(req.params.bloc, periode);
    if (!detail) return res.status(404).json({ success: false, message: "Ce détail n'existe pas." });
    return res.json({ success: true, ...detail });
  } catch (err) {
    console.error("❌ Erreur détail du tableau de bord :", err);
    return res.status(500).json({ success: false, message: "Erreur lors du chargement du détail." });
  }
};
