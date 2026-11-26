# Tests automatiques BAMTI

À lancer **après chaque ajout ou modification**, avant de déployer : si un test échoue, quelque chose a été cassé.

## Lancer les tests

| Projet | Commande (depuis le dossier) | Durée |
|---|---|---|
| Serveur (`server/`) | `npm test` | ~1 min 30 |
| Application revendeur (`revendeur/`) | `npm test` | ~10 s |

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
| `tests/serveur/verifier-base.test.js` | Contrôle de la base avant déploiement (`scripts/verifierBase.js`) : tout est en place sur bamti_test ; table et colonne absentes signalées |
| `tests/serveur/retrait.test.js` | Stock réel, écran « Retrait » : recherche du bon (espaces, tiret, AZERTY), retrait, retour, double envoi, droits, enchaînement vente → retrait → retour → annulation |
| `tests/serveur/cartes.test.js` | Cartes à code-barres : numéro (12 chiffres + clé), impression unitaire et en lot, remplacement, membres de la famille, droits |
| `tests/serveur/revendeur-sync.test.js` | Envoi par uuid, anti-doublon, rechargement, validation admin des anciennes données (dates sans journée), versement tardif |
| `revendeur/tests/unit/journeeStore.spec.ts` | Journée côté téléphone : peut-il vendre et combien (chargé − vendu sur le téléphone), versements, mémoire du dernier état, demande sans doublon, clôture (envoi d'abord, arrêt si refus, écart commenté) |
| `revendeur/tests/unit/http.spec.ts` | Serveur injoignable : message clair en français au lieu de « Failed to fetch » ; erreur du serveur gardée |
| `revendeur/tests/unit/envoiAuto.spec.ts` | Envoi automatique : après une saisie, au retour du réseau, au premier plan, toutes les 5 minutes ; rien sans réseau / connexion / file vide ; un envoi à la fois ; client sans vente laissé de côté ; état affiché |
| `revendeur/tests/unit/dataStore.spec.ts` | Saisie hors ligne, file d'attente, envoi, rechargement sans doublon, migration |

À venir (priorité 2 puis 3) : commandes, réservations, tickets, revendeurs, personnel / salaires, dépenses, matériel, rapports.

## Écrire un test

Copier un fichier existant. Outils dans `tests/helpers/base.js` :
`viderBase()`, `connecterWeb('caissier')` → `{ agent, user }` (navigateur connecté), `connecterMobile()` → `{ token, user }`,
`creerClient()`, `creerUtilisateur(profil)`. Vérifier l'état de la base (modèles Sequelize) plutôt que le texte des pages.
