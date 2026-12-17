// Services de l'usine (décisions du 2026-12-12) : interrupteur de la règle « une personne du profil usine ne fait
// une opération que pendant son service ouvert » (application « BAMTI Usine » et écrans web).
//
//   servicesActifs: false → fonctionnement actuel : l'usine travaille sans service.
//   servicesActifs: true  → le gestionnaire ou l'admin ouvre le service de la personne ; elle le termine sur sa
//                           tablette (tout est envoyé d'abord) ; le gestionnaire ou l'admin confirme la fermeture.
//
// Le profil gestionnaire (saisies de secours) n'est jamais soumis au service.
// Passer à true le jour choisi, après avoir ouvert le service des personnes présentes.
module.exports = {
  servicesActifs: true,
};
