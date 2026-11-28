# Tests automatiques BAMTI

À lancer **après chaque ajout ou modification**, avant de déployer : si un test échoue, quelque chose a été cassé.

## Lancer les tests

| Projet | Commande (depuis le dossier) | Durée |
|---|---|---|
| Serveur (`server/`) | `npm test` | ~1 min 30 |
| Application revendeur (`revendeur/`) | `npm test` | ~10 s |
| Application « BAMTI Usine » (`usine/`) | `npx vitest run` (tests unitaires) ; `npm test` lance aussi le test Playwright, qui demande `npx playwright install` une première fois | ~5 s |

Résultat attendu : `Tests: N passed` sans aucun `failed`.
Un seul fichier : `npx jest tests/serveur/ventes.test.js` (serveur) ou `npx vitest run tests/unit/dataStore.spec.ts` (app).

## Base de test

Le serveur teste sur **`bamti_test`**, jamais sur `bamti_gestion` ni en production :
- `config/db.js` choisit `bamti_test` quand `NODE_ENV=test` (mis automatiquement par `tests/setup/env.js`) ;
- `tests/helpers/base.js` refuse de vider une autre base que `bamti_test`.

Chaque fichier de test **vide** `bamti_test` avant de travailler. Création et mise à jour de la structure :
section « Base de test bamti_test » à la fin de `commandes.txt`.
**À chaque nouveau SQL (ALTER / CREATE) ajouté dans commandes.txt, l'exécuter aussi sur bamti_test.**

## Ce qui est couvert

| Fichier | Contenu |
|---|---|
| `tests/serveur/pages.test.js` | Chaque page web s'ouvre (200) pour chaque profil autorisé, et renvoie vers le tableau de bord sinon (droits de `config/permissions.js`) |
| `tests/serveur/ventes.test.js` | Création (total, échelonnée, livrée), refus, interdiction de modifier / supprimer, annulation, versements, journée clôturée |
| `tests/serveur/caisse.test.js` | Clôture, remise, réception, refus, annulation, droits |
| `tests/serveur/stock.test.js` | Production, sortie à la vente, restitution à l'annulation, menu « Stock d'eau », règles du stock réel (`scripts/testStockEau.js`) |
| `tests/serveur/mobile-auth.test.js` | Connexion de l'app revendeur, jeton, routes protégées |
| `tests/serveur/reservations.test.js` | Réservations et stock : sortie à la livraison (avant la bascule), bon (après), « livrée » refusée tant que le bon n'est pas retiré, annulation |
| `tests/serveur/bons.test.js` | Stock réel, bons non soldés : contenu, total = stock engagé, par client, filtres, ancienneté et couleurs, droits |
| `tests/serveur/pertes.test.js` | Stock réel, pertes et casse : saisie, refus (motif, quantité, stock), double envoi, totaux par motif et période, annulation par l'admin, droits |
| `tests/serveur/inventaires.test.js` | Stock réel, inventaire : comptage à l'aveugle, confirmation, ajustement, double clic, stock changé pendant la confirmation, rappel hebdomadaire, droits |
| `tests/serveur/journee-revendeur.test.js` | Étape 1 bis, règles de la journée du revendeur : demande, validation (bon du total), modification, annulation, chargement en totalité, reste à vendre, vérification des ventes, retour du soir (dette, anomalie, stock, bon clôturé) |
| `tests/serveur/revendeurs-jour.test.js` | Étape 1 bis, page « Revendeurs du jour » : affichage, valider / modifier / annuler (admin, gestionnaire), demande de secours et chargement (gestionnaire, magasinier), chargement depuis l'écran Retrait, droits, pastille du menu, avant la bascule |
| `tests/serveur/caisse-revendeur.test.js` | Étape 1 bis, le revendeur dans le circuit de caisse : clôture et remise (gestionnaire / admin), acceptation, refus puis renvoi, annulation, écart commenté, gestionnaire → admin, pages Recevoir et Suivi |
| `tests/serveur/mobile-journee.test.js` | Étape 1 bis, API mobile de la journée : état du jour, demande, ventes bloquées puis limitées à la synchronisation, clôture (validation automatique, remise ou « rien à remettre »), remise annulée / renvoyée, journée oubliée |
| `tests/serveur/retour-revendeur.test.js` | Étape 1 bis, retour du soir (web) : accès (journée clôturée ; magasinier, gestionnaire), écran à l'aveugle, dette, manque de bonus, anomalie, stock remis, bon clôturé, retour d'un jour précédent, pastille, avant la bascule |
| `tests/serveur/secours-revendeur.test.js` | Étape 1 bis, clôture de secours (web) : accès (admin, gestionnaire ; journée ouverte et chargée), motif obligatoire, ventes reçues validées, remise à soi-même reçue tout de suite ou en attente chez l'admin, écart, rien encaissé, journée oubliée |
| `tests/serveur/suivi-revendeur.test.js` | Étape 1 bis, suivi des revendeurs (journées, remise, retour, secours), rattrapage des anciennes données (admin, refusé si une journée existe), dettes (total, détail, période), « À vérifier » (anomalies, clôtures de secours, commentaire obligatoire, pastille, droits) |
| `tests/serveur/verifier-base.test.js` | Contrôle de la base avant déploiement (`scripts/verifierBase.js`) : tout est en place sur bamti_test ; table, colonne et **valeur de liste (ENUM)** absentes signalées (cas du profil « usine » enregistré vide) ; heure du serveur et avertissements (horloge ou fuseau de MySQL différents) |
| `tests/serveur/usine-profil.test.js` | Profil « usine » : menus (usine, magasinier, admin), production / pertes / inventaire (usine, gestionnaire en secours, admin en consultation), magasinier limité aux matières et au matériel |
| `tests/serveur/scan-api.test.js` | Étape 2, API de l'application de scan : connexion (usine, gestionnaire ; autres refusés), sécurité croisée avec l'application revendeur, lecture d'un bon, retrait / retour (usine seule), bons ouverts, envoi groupé hors ligne (anomalie, doublon, erreurs), heure de l'opération, opérations du jour (production comprise), retour sans motif refusé (en ligne et envoi groupé), heure et fuseau du serveur dans chaque réponse (contrôle de l'horloge de la tablette) |
| `tests/serveur/scan-revendeur.test.js` | Étape 2, API revendeurs de l'application de scan : liste du jour (à charger, chargés, retours à faire y compris d'hier), chargement par le numéro du bon (refus : second envoi, non validée, annulée, bon de vente), préparation du retour (rien de prérempli), retour du soir (dette, manque de bonus, anomalie, stock remis, bon clôturé), droits (gestionnaire en consultation, jeton revendeur refusé) |
| `tests/serveur/scan-stock.test.js` | Étape 2, API production / pertes / inventaire / stock du moment de l'application de scan : production (uuid anti-doublon, date aujourd'hui ou hier, qui a saisi), pertes (motif, doublon, anomalie si reçue plus de 24 h après, annulées signalées), inventaire en deux temps (écart après comptage, refus si le stock a bougé, double envoi), gestionnaire en secours, jeton revendeur refusé |
| `tests/serveur/scan-mot-de-passe.test.js` | Étape 2, changement du mot de passe depuis l'application « BAMTI Usine » : nouveau valable dans l'application et sur le web, ancien refusé ; actuel faux (400, session gardée) ; trop court, identique ; gestionnaire ; jeton revendeur refusé |
| `tests/serveur/scan-anomalies.test.js` | Étape 2, anomalies de l'application « BAMTI Usine » dans « À vérifier » : doublon hors ligne (auteur, bon, autres retraits, raison), reçue plus de 24 h après le scan, « En retard » après 48 h, commentaire obligatoire, historique, stock non modifié, opérations du web exclues, admin seul, pastille, lien dans le menu Stock |
| `tests/serveur/tournees.test.js` | Étape 3, tournées de livraison : création (prévu = reste, stock inchangé, livreur obligatoire), refus (autre type, rien à livrer, bon annulé, déjà sur une feuille non rentrée), départ (tout par défaut, ligne baissée ou à 0, dépassement, double envoi), retour (ligne par ligne, stock remonté, bon resté ouvert, ramené > chargé refusé), annulation (préparée seulement), livreur, numéro unique parmi bons et tournées |
| `tests/serveur/commandes-bons.test.js` | Étape 3, commandes et bons : avant la bascule comme avant ; bon à la création ; modification (le bon suit) et annulation tant que rien n'est parti ; validation refusée (rien livré, tournée pas rentrée) ; vente du livré, livreur des tournées, reste abandonné, stock non touché ; deux tournées, retrait à l'usine ; liste des commandes ; script des commandes en attente à la bascule |
| `tests/serveur/scan-tournees.test.js` | Étape 3, API tournées de « BAMTI Usine » : code scanné bon / tournée / inconnu, détail (prévu, reste actuel), départ (quantités, double envoi, refus), retour (livré, stock remis, ligne oubliée), réservation livrée, liste du jour (à charger, à rentrer, en retard), « Mes opérations » regroupées, droits |
| `tests/serveur/famille-dotation.test.js` | Étape 4, dotation de la famille : bon et dotation ensemble (sans vente), bon imprimé (QR, récapitulatif), compté dès le bon, refus (au-delà, sans plafond), admin et gestionnaire dotent aussi, remise partielle à l'usine, derniers bons, annulation (gestion, motif, pas après une remise) |
| `tests/serveur/famille-exception.test.js` | Étape 4, exception de l'admin : accorder depuis la page Membres et depuis la fiche de la carte (motif obligatoire, membre débloqué, historique), annuler avec motif même après usage, pas deux fois, gestionnaire et caissier refusés, pas de formulaire sans plafond |
| `tests/serveur/famille-statistiques.test.js` | Étape 4, statistiques de la famille : donnés, remis par l'usine, reste à remettre, exceptions, valeur estimée, total famille, bons annulés exclus, membres désactivés, périodes (mois, mois dernier, libre, dates invalides), détail d'un membre, admin seul et lien du menu |
| `tests/serveur/famille-plafonds.test.js` | Étape 4, plafonds de la famille : enregistrement (qui et quand), vide = pas de plafond, entiers, cohérence jour ≤ semaine ≤ mois, tout vider, baisser sous le pris, liste (non réglé, pris / reste, peut prendre, bloqué), plafonds réservés à l'admin, « Lire une carte » pour admin, gestionnaire et caissier |
| `tests/serveur/carte-chargement.test.js` | Étape 4, chargement de la carte client : vente « carte » payée + paiement du caissier + crédit, sans bon ni sortie de stock, reçu (ancien → nouveau solde), réimpression, prix prérempli, refus (quantité, prix, Anonyme, journée clôturée, carte désactivée), page des ventes (libellé, pas d'annulation, pas de vente « carte » par le formulaire), droits |
| `tests/serveur/carte-retrait.test.js` | Étape 4, retrait avec la carte client : débit dès le bon, bon carte prépayée sans vente, stock inchangé jusqu'au scan, bon imprimé (ancien solde → retiré → reste), récapitulatif figé à la réimpression, refus (au-delà du solde, solde épuisé), remise partielle, annulation (admin, gestionnaire, motif, pas après une remise), droits |
| `tests/serveur/carte-releve.test.js` | Étape 4, relevé de la carte client : lignes, solde après chaque opération, totaux, périodes, accès (caissier, gestionnaire, admin, page Clients) ; annulation d'un chargement (admin, motif, vente annulée, paiement retiré, refus si utilisé en partie, carte remplacée ou déjà annulé) ; carte perdue (bon de l'ancienne carte valable, ancienne refusée, nouvelle carte avec le solde, relevé des deux cartes) |
| `tests/serveur/cartes-deploiement.test.js` | Étape 4, mise en déploiement des cartes : dotation et retrait refusés tant que les bons ne sont pas activés (chargement, lecture, relevé possibles), script `controleCartes` en lecture seule (tout en ordre, puis chaque problème signalé), fiche `fiche-cartes.html` |
| `tests/serveur/carte-lecture.test.js` | Étape 4, lire une carte à la caisse : scan du lecteur (symboles convertis), saisie avec espaces, fiche client (solde, opérations), fiche famille (sans plafond bloqué, périodes, peut prendre, épuisé), membre désactivé, erreurs (longueur, chiffre de contrôle, inconnue, remplacée), droits et lien du menu Caisse |
| `tests/serveur/carte-comptes.test.js` | Étape 4, compte des cartes : périodes (lundi → dimanche, mois), carte client (chargement, retrait, solde insuffisant, mauvaise carte), carte perdue (transfert dans le relevé), famille (refus sans plafond, trois plafonds et plus petit reste, plafond seul, exception dans les périodes en cours, compteurs sur toutes les cartes, membre désactivé), annulation (recrédit, chargement utilisé, pas deux fois), contrôle des soldes |
| `tests/serveur/bascule.test.js` | Étape 3, commande unique de la bascule (`scripts/bascule.js`) : refus si les bons ne sont pas activés, bons des commandes en attente, réservations non livrées et tickets non livrés, compte rendu, relancer ne crée rien |
| `tests/serveur/tickets-bons.test.js` | Étape 3, tickets et bons : bon à l'ouverture (bénéficiaire client — personne, voiture), remise du bon par la caissière (BON REMIS, qui et quand, fiche avec QR), LIVRE automatique et retour, vente du retiré sans sortie (reste abandonné, refus si rien retiré), modification et annulation, script des tickets non livrés, ticket livré sans bon vendu sans sortie, avant la bascule comme avant |
| `tests/serveur/tournees-suivi.test.js` | Étape 3, suivi des tournées (web) : liste (filtres, totaux, en retard toujours visible), pastille et lien du menu, détail (qui et quand, état des commandes, à valider, réimprimer), départ et retour en secours (usine, gestionnaire ; source web ; refus), droits (admin en consultation, caissier sans accès) |
| `tests/serveur/tournees-reservations.test.js` | Étape 3, feuilles des réservations : du jour + en retard, feuille (adresse, « Payé », sans montant), retour vers « Non livrées », cases non cochables, feuilles du jour, annuler (gestion), réservation livrée en entier marquée « livrée » au retour (livreur de la feuille), livrée en partie repart avec son reste, script des réservations non livrées à la bascule, avant la bascule comme avant |
| `tests/serveur/tournees-commandes.test.js` | Étape 3, feuille « Commandes du jour » : imprimer = créer la tournée (du jour + en retard), feuille (QR, lignes, Livré, Signature, total, véhicule), reste d'une commande livrée en partie, refus (rien coché, chauffeur / immatriculation, déjà sur une feuille), cases non cochables, feuilles du jour, réimprimer, annuler (gestion, motif, pas après le départ), avant la bascule comme avant |
| `tests/serveur/retrait.test.js` | Stock réel, écran « Retrait » : recherche du bon (espaces, tiret, AZERTY), retrait, retour, double envoi, droits, enchaînement vente → retrait → retour → annulation |
| `tests/serveur/cartes.test.js` | Cartes à code-barres : numéro (12 chiffres + clé), impression unitaire et en lot, remplacement, membres de la famille, droits |
| `tests/serveur/revendeur-sync.test.js` | Envoi par uuid, anti-doublon, rechargement, validation admin des anciennes données (dates sans journée), versement tardif |
| `revendeur/tests/unit/journeeStore.spec.ts` | Journée côté téléphone : peut-il vendre et combien (chargé − vendu sur le téléphone), versements, mémoire du dernier état, demande sans doublon, clôture (envoi d'abord, arrêt si refus, écart commenté) |
| `revendeur/tests/unit/http.spec.ts` | Serveur injoignable : message clair en français au lieu de « Failed to fetch » ; erreur du serveur gardée |
| `revendeur/tests/unit/envoiAuto.spec.ts` | Envoi automatique : après une saisie, au retour du réseau, au premier plan, toutes les 5 minutes ; rien sans réseau / connexion / file vide ; un envoi à la fois ; client sans vente laissé de côté ; état affiché |
| `revendeur/tests/unit/dataStore.spec.ts` | Saisie hors ligne, file d'attente, envoi, rechargement sans doublon, migration |
| `revendeur/tests/unit/apk.spec.ts` | APK de production de l'application revendeur (`npm run apk`) : mêmes garde-fous que l'usine (`.env.local`, https, clé de signature ; adresses en commentaire ignorées), numéro de version augmenté |
| `usine/tests/unit/code.spec.ts` | Application « BAMTI Usine » : numéro du bon (espaces, tirets, clavier AZERTY, 10 chiffres, QR étranger refusé) |
| `usine/tests/unit/onglets.spec.ts` | Onglets du bas selon les droits (usine, gestionnaire, aucun droit) |
| `usine/tests/unit/session.spec.ts` | Connexion en ligne (droits gardés, reprise au redémarrage), refus du serveur, sans Internet (pas de connexion hors ligne), session expirée (au démarrage, 401), 403 sans déconnexion, changement du mot de passe, déconnexion |
| `usine/tests/unit/regles.spec.ts` | Écran du bon : alerte de double remise (moins de 30 min), blocages (soldé, annulé, clôturé, revendeur), retour possible, quantité (1 à max), motif du retour obligatoire (« Autre » à préciser) |
| `usine/tests/unit/bons.spec.ts` | Appels au serveur : lecture d'un bon, bon introuvable, retrait (code, quantité, uuid, heure), double appui = même uuid, retour avec motif, refus du serveur, mes opérations |
| `usine/tests/unit/revendeurs.spec.ts` | Onglet Revendeurs : calcul en direct du retour du soir (mêmes règles que le serveur : manque, manque sur le bonus, dette, surplus ; `0` accepté ; champs invalides), retour en retard, bon de revendeur pas à charger (raison), compteur de l'onglet (usine seulement, hors ligne = dernier connu), appels au serveur (liste, chargement, retour) |
| `usine/tests/unit/tournees.spec.ts` | Onglet Livraisons → Tournées : départ (tout le prévu, au plus le reste, 0 au reste, au moins un sachet), retour (on tape ce qui revient, livré calculé, ligne vide, revenu > chargé, ligne non chargée), libellés, onglet « Livraisons », appels au serveur (code scanné, lecture, départ, retour, refus), compteur (usine seulement) |
| `usine/tests/unit/stock.spec.ts` | Onglet Stock : quantité (sans maximum), comptage d'inventaire (0 accepté), motif de perte (liste du web, « Autre » à préciser), date de production (aujourd'hui / hier), écart signé, appels au serveur (production avec uuid, déjà reçue, date trop ancienne, listes du jour, perte, inventaire vérifier puis valider, refus 409 « recomptez ») |
| `usine/tests/unit/horloge.spec.ts` | Date, heure et fuseau de la tablette : 5 minutes d'écart tolérées, mauvaise heure / date / fuseau refusés avec un message clair, connexion refusée, revérification à chaque réponse du serveur |
| `usine/tests/unit/hors-ligne.spec.ts` | Hors ligne : copie des bons (reste recalculé, deuxième retrait bloqué, bon inconnu), retrait / production / perte gardés sans réseau, refus du serveur non gardé, envoi groupé puis un par un, refus définitif gardé en rouge, opérations de Malan envoyées avec son jeton quand Issa est connecté, jeton expiré → attente de sa connexion, 401 d'un tiers sans fermer la session, jeton oublié à la déconnexion |
| `usine/tests/unit/apk.spec.ts` | APK de production (`npm run apk`) : refusée si `.env.local` existe, si l'adresse du serveur n'est pas en https, si la clé de signature manque ; numéro de version augmenté |

À venir (priorité 2 puis 3) : commandes, réservations, tickets, revendeurs, personnel / salaires, dépenses, matériel, rapports.

## Écrire un test

Copier un fichier existant. Outils dans `tests/helpers/base.js` :
`viderBase()`, `connecterWeb('caissier')` → `{ agent, user }` (navigateur connecté), `connecterMobile()` → `{ token, user }`,
`creerClient()`, `creerUtilisateur(profil)`. Vérifier l'état de la base (modèles Sequelize) plutôt que le texte des pages.
