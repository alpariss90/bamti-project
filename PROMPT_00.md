# PROMPT 00 — Reprise du contexte BAMTI

> À coller en début de nouvelle session Claude Code (dans le dossier `bamti`).
> Dernière mise à jour : 2026-11-26 (Étape 1 bis terminée + profil usine ; Étape 2 TERMINÉE (F1 à F10) ; Étape 3 TERMINÉE (F1 à F9) ; prochaine : Étape 4 ; déploiement global à la fin).

---

Bonjour. Tu reprends le projet **BAMTI** avec moi. Voici le contexte complet pour reprendre exactement là où on s'était arrêtés.

## 1. Qui je suis et comment on travaille

- Je suis le développeur du projet BAMTI (usine d'eau en sachets, Niger). Je parle français, réponds-moi en français.
- **Quand je pose une question ou dis « explique-moi d'abord », tu expliques sans coder.** Tu ne codes qu'après mon feu vert (« GO », « vas-y », etc.).
- Tu vérifies toujours dans le code avant d'affirmer quelque chose.
- Tu respectes le style du code existant (commentaires en français, mêmes idiomes).
- Ne commit pas sans que je le demande. Branche de travail : `claude`.
- Mon client est le **patron de BAMTI**, il n'est pas technicien : tout document pour lui doit être sans jargon.
- **Tout SQL à exécuter et toute procédure de déploiement vont dans `server/commandes.txt`.** Tout nouveau SQL doit aussi être exécuté sur la base de test `bamti_test`.
- **Tests : ne les lance PAS automatiquement après une modification.** C'est moi qui les lance. Si je trouve des erreurs, je te demande de relancer, d'analyser et de corriger.

## 2. Structure du projet

- `server/` : application Node.js / Express / Sequelize (MySQL) / vues EJS + Bootstrap 5. Lancer les commandes depuis `server/`.
  - `controllers/`, `routes/`, `models/`, `views/`, `services/`, `middleware/`, `config/` (menu.js, permissions.js, caisse.js, db.js).
  - `commandes.txt` : scripts SQL des évolutions de base et procédures de déploiement.
  - `routes/api/mobile.js` + `controllers/mobileDataController.js` : API JWT pour l'app revendeur.
  - `tests/` : tests automatiques (voir § 6).
- `revendeur/` : application mobile **Ionic + Vue + Capacitor** (revendeurs). Elle servira de modèle pour la future app de scan.
- Profils utilisateurs (`models/user.js`) : admin, visualisation, caissier, magasinier, revendeur, gestionnaire, **usine** (ajouté le 2026-11-26).
- **Décision du patron (2026-11-26) : le profil « usine » gère tout ce qui concerne les sachets d'eau à l'usine** (production, statistiques, retrait des bons, bons non soldés, revendeurs du jour : chargement, demande de secours, retour du soir ; pertes et casse ; inventaire). **Le magasinier ne garde que les matières et le matériel.** Le gestionnaire peut saisir **en secours** la production, les pertes et l'inventaire ; l'**admin consulte** (il garde l'annulation d'une perte) ; **seule l'usine fait sortir ou rentrer des sachets** (retrait, chargement et retour du soir des revendeurs). Droits détaillés : `server/config/permissions.js`. **Partout où ce fichier parle du « magasinier » pour l'eau (Étape 1, Étape 1 bis), lire « usine ».**
- MySQL local : XAMPP (`C:\xampp8\mysql\bin`), utilisateur root sans mot de passe. Base de développement : `bamti_gestion`. Base de test : `bamti_test`.

## 3. Règles métier déjà validées

- **Une vente n'est jamais modifiée ni supprimée, seulement annulée.** L'annulation l'archive dans `ventes_annuler`, retire ses paiements et restitue le stock. Les routes de modification et de suppression (web et mobile) sont commentées.
- Module caisse / clôture de journée : `services/caisse.js`. Seuls **caissier et gestionnaire** clôturent leur journée. Après clôture, plus aucun paiement à cette date (`verifierJourneeNonCloturee`).
- Stock d'eau actuel = Σ production (`stock_sachet_entrees`) − Σ sorties (`stock_sachet_sorties`). Il est calculé dans `controllers/stockSachetController.js` et affiché dans le menu gauche (« Stock d'eau : X sachets »).
- ~~**Bug connu** : les réservations ne créent aucune sortie de stock.~~ **Corrigé le 2026-11-25** (Étape 1, fonctionnalité 4) : sortie à « Marquer livrée » avant la bascule, bon d'enlèvement après.
- Les ventes revendeurs ne font pas baisser le stock : **voulu**. **Décision du 2026-11-25 : la sortie passe par le chargement du matin et le retour du soir (Étape 1 bis, § 5.10)**, pas par un bon par vente.

## 4. Travaux faits le 2026-11-15 (commités : `c28e664 preparation gest stock par scan`)

### 4.1 Application revendeur : synchronisation par uuid (FAIT, testé)

L'app revendeur n'était **qu'en test avec quelques revendeurs** : les données passées ne sont pas des enjeux réels.

**Problèmes corrigés :**
- Un versement fait après la validation de sa vente n'arrivait jamais dans les comptes (et l'app pouvait créer une vente en double).
- Deux ventes ou deux versements identiques le même jour ne comptaient que pour un.
- Après « Mise à jour », le téléphone affichait chaque vente en double.

**Solution :**
- Chaque client, vente et paiement reçoit un **uuid** sur le téléphone à la saisie. Cet uuid suit l'opération : téléphone → `clients_tmp` / `ventes_tmp` / `paiements_tmp` → `ventes` / `paiements`.
- SQL (fin de `commandes.txt`, section « Application revendeur : identifiant unique ») : colonnes `uuid` (UNIQUE) sur les 5 tables et `ventes_tmp.id_vente_officielle`.
- `/api/mobile/sync` :
  - reconnaît les doublons par uuid ;
  - un paiement désigne sa vente par `vente_uuid` ;
  - la réponse donne `acceptes` (liste des uuid) et `erreurs` ;
  - **un envoi sans uuid (ancienne app) est refusé (426, « mettez-la à jour »)**.
- `/restore` et `/bootstrap` renvoient les mêmes données, avec l'uuid et l'état (`envoyee` / `validee`).
- Validation web `/revendeurs/sync` (`syncRevendeurController.js`) :
  - elle reste **manuelle par l'admin** (revendeur + date) ;
  - les paiements sont traités à part : ceux datés **du jour choisi ou avant**, y compris sur une vente validée un jour précédent ;
  - une vente soldée passe en « total » ;
  - nouveau tableau « En attente de validation » avec un bouton « Valider » par ligne.
- App (`revendeur/src/stores/dataStore.ts`) :
  - uuid à la saisie, plus de versement à 0 F, la vente n'est plus renvoyée en entier ;
  - le rechargement remplace les copies déjà envoyées par celles du serveur (fusion par uuid) ;
  - les données de l'ancienne version sont migrées au lancement ;
  - état affiché sur chaque vente et chaque versement : « Sur le téléphone », « Envoyée » ou « Validée » ;
  - bug corrigé : à la connexion, les ventes non envoyées pouvaient être effacées.
- **Pas encore déployé.** La procédure en 8 étapes est dans `commandes.txt`. Il faut faire synchroniser les revendeurs avec l'ancienne app AVANT de déployer le serveur, puis installer la nouvelle APK.
- Le SQL uuid est appliqué sur `bamti_test` **et sur `bamti_gestion`** (vérifié le 2026-11-25).

### 4.2 Tests automatiques (FAIT)

- Serveur : Jest + Supertest. `npm test` dans `server/` : **381 tests, tous OK** (environ 1 min 30). Guide : `server/tests/LISEZMOI.md`.
  - `config/db.js` utilise `bamti_test` quand `NODE_ENV=test`. Un verrou dans `tests/helpers/base.js` interdit de vider une autre base.
  - Fichiers : `pages.test.js` (chaque page × chaque profil), `ventes`, `caisse`, `stock` (inclut `scripts/testStockEau.js`), `mobile-auth`, `revendeur-sync`.
  - Création ou réinitialisation de `bamti_test` : fin de `commandes.txt`.
- App revendeur : Vitest. `npm test` dans `revendeur/` : **15 tests sur `dataStore`, tous OK**.
- Restent à couvrir : priorité 2 (commandes, réservations, tickets, revendeurs, personnel / salaires) et priorité 3 (dépenses, matériel, rapports).
- **Vue `situation_detail_vente`** (tableau de bord) : elle manquait en local. Sa définition, reprise de la production et adaptée à MariaDB 10.4, est à la fin de `commandes.txt`. Elle est **créée sur `bamti_test` et sur `bamti_gestion`** (ainsi que `situation_depense_vente_30`, vérifié le 2026-11-25).

### 4.3 Cartes à code-barres : génération et impression (FAIT, non commité, non déployé)

- Tables `cartes` et `membres_famille` : SQL dans `commandes.txt` (section « Cartes à code-barres »). **Exécutées sur `bamti_test` et sur `bamti_gestion`** (vérifié le 2026-11-25).
- Code :
  - `services/cartes.js` : numéro de 12 chiffres = 11 aléatoires (le premier non nul) + clé de Luhn ; création ; remplacement ; code-barres SVG via **bwip-js** (nouvelle dépendance : `npm install` au déploiement) ;
  - `controllers/carteController.js` (`POST /cartes/imprimer`, `POST /cartes/remplacer`) et `controllers/membreController.js` (`/membres/index`) ;
  - `config/carte.js` : textes, adresse et couleurs des cartes ;
  - vues `cartes/impression.ejs` (2 pages de 85,6 × 54 mm par carte, vérifiées par un rendu PDF), `membres/index.ejs`, `partials/cartes_actions.ejs`.
- Liste des clients (`/personnes/index`) : cases à cocher, colonne « Carte », « Imprimer les cartes sélectionnées », « Générer / imprimer », « Remplacer la carte ».
- Menu : Paramètres → « Membres de la famille ».
- Droits : `cartes` (admin, gestionnaire) et `membres` (admin). Une carte famille exige `membres`.
- Règles :
  - une seule carte active par titulaire : réimprimer garde le même numéro ;
  - carte perdue : remplacement avec motif obligatoire, nouveau numéro, solde repris ;
  - membre désactivé : sa carte est désactivée.
- Tests : `tests/serveur/cartes.test.js` + `/membres/index` dans `pages.test.js`. **Écrits mais pas encore lancés** (c'est l'utilisateur qui lance `npm test`).
- Tableau de bord (`views/dashboard/index.ejs`) : la page ne plante plus quand il n'y a encore aucune vente (`bestMois` vide). Corrigé avec les tests, non commité.
- Pas encore fait (Étape 4 suite) : lecture de la carte à la caisse, solde prépayé, dotation famille, plafonds, statistiques.

## 5. Grand projet en cours : stock d'eau réel (bons d'enlèvement, scan, cartes)

**Document de conception de référence** : `BAMTI — Stock d'eau réel bons d'enlèvement, scan et cartes.docx`, à la racine du projet (export du 2026-10-31). Il fait foi : relis-le avant de coder une étape.
- Version simple pour le patron : `Downloads/BAMTI — Le nouveau suivi du stock d'eau, expliqué simplement.docx/.pdf`.
- Liens Claude Docs (pas lisibles depuis Claude Code) : technique https://claude.ai/artifact/G5nB9cqKmcvNJaPwLcXfz2, patron https://claude.ai/artifact/XFkdK7GgKL5MQY2DZCpBBs.

### 5.1 Problème et principe

Le stock (production − ventes) baisse à la vente, pas quand les sachets quittent l'usine. Plusieurs situations le faussent :
- achats non retirés ;
- livraisons partielles et retours des chauffeurs ;
- famille qui se sert sans trace ;
- réservations sans aucune sortie de stock ;
- pertes jamais saisies.

**Principe** : la vente devient un événement d'argent seulement. **Seul le scan d'un bon à l'usine fait sortir des sachets.**

**Règle d'or de la mise en service : aucun sachet ne sort sans scan.** Les ventes ne retirant plus rien, un sachet sorti sans scan rendrait le stock pire qu'aujourd'hui.

### 5.2 Le bon d'enlèvement (une seule logique pour toutes les sources)

- **Champs** : code, origine (`vente`, `commande`, `reservation`, `ticket`, `carte_famille`, `carte_prepaye`), quantité due, quantité enlevée, reste.
- **Statuts** : `ouvert`, `partiel`, `solde`, `annule`.
- **Code** : aléatoire et opaque dans le QR (jamais l'id de la vente), imprimé aussi en clair pour une saisie à la main.
  - Le document montrait l'exemple `BE-7K3M9Q`. **L'Étape 0 a retenu un code de 10 chiffres** (`services/stockEau.js`, avec conversion AZERTY).
- **Règles** :
  - enlèvement partiel possible : le reste demeure sur le bon ;
  - un bon soldé est refusé au scan, en affichant la date, l'heure et la personne du dernier retrait ;
  - une vente annulée annule son bon.
- Bons jamais retirés : aucune action. Ils restent visibles dans le stock engagé et dans la liste des bons non soldés par client, avec leur ancienneté.

### 5.3 Les trois chiffres du stock et les mouvements

- **Stock physique** = production − enlèvements + retours − pertes ± ajustements d'inventaire.
- **Stock engagé** = reste à enlever des bons ouverts (ce qui est déjà vendu).
- **Stock disponible** = physique − engagé (ce qu'on peut encore vendre).

| Mouvement | Effet | Déclenché par |
|---|---|---|
| Production | + | Saisie de production (existant, `stock_sachet_entrees`) |
| Enlèvement | − | Scan d'un bon à l'usine |
| Retour | + | Rescan d'un bon ou d'une tournée (chauffeur qui ramène) |
| Dotation famille | − | Scan d'un bon issu d'une carte famille |
| Perte / casse | − | Saisie avec motif |
| Ajustement d'inventaire | ± | Écart entre comptage et stock calculé (avec la personne et la date) |

Inventaire au début : une fois par semaine.

### 5.4 Parcours par source

- **Vente usine (caisse)**
  - Le serveur crée la vente, le paiement et un bon de la quantité vendue. Le reçu porte le QR et le code en clair.
  - À l'usine, le scan affiche le client et le reste. On valide tout, ou on ajuste vers le bas.
- **Commandes du jour (tournée)**
  - Sur `/commandes/jour`, l'impression crée une **tournée** qui regroupe les bons. Le QR désigne la tournée.
  - **Départ** : scan, puis on valide le chargement. Chaque bon est enlevé.
  - **Retour** : rescan, puis on saisit la **quantité ramenée ligne par ligne**. Elle rentre en stock (mouvement « retour »).
  - Le bon du client reste ouvert et peut être rechargé dans une autre tournée.
- **Réservations** : même logique (bon + QR de tournée sur la feuille du jour). Cela corrige l'absence actuelle de sortie de stock.
  - **Précision de l'utilisateur (2026-11-25)** : le livreur part avec la **liste imprimée** (« Réservations du jour » et « Non livrées »), pas avec les bons individuels. Les QR doivent donc être **sur cette liste**. Décision : rien maintenant (tout sera déployé ensemble) ; à l'**Étape 3**, la liste imprimée porte le QR de tournée (un scan = toute la feuille) et, si utile, un petit QR par ligne pour un retrait isolé.
- **Tickets** : le QR du bon figure sur l'impression après livraison (`/tickets/index`). « Effectuer vente » ne retire plus le stock.
- **Ventes revendeurs** : ~~bon d'enlèvement aussi (décision du 2026-11-15)~~ → **remplacé le 2026-11-25 par la journée du revendeur (demande, chargement, clôture, retour) : voir § 5.10.**

### 5.5 Cartes à code-barres (une par personne, lues à la caisse)

- **Numéro** : 12 chiffres uniquement (ex. `482109375618`, le dernier est la clé de Luhn), au format **Code 128**, imprimé en clair.
  - Le code-barres ne contient que ce numéro : la personne et le solde restent sur le serveur.
  - Visuels : `server/public/images/Carte … Recto/Verso.png`.
  - Les anciens PDF `BAMTI_Cartes_CLIENT_200.pdf` et `BAMTI_Cartes_FAMILLE_30.pdf` (lots pré-imprimés de l'ancienne idée, numéros sans clé valide) ont été **supprimés le 2026-11-27**.
- **Carte famille** :
  - La caisse scanne la carte et saisit la quantité. **Aucune vente n'est créée.** Un bon à QR est imprimé, l'usine le scanne, et la sortie est enregistrée en « dotation famille » rattachée à la personne.
  - **Statistiques** : un tableau par personne (jour, mois, période) et le total de la famille.
  - **Plafonds facultatifs par membre** (jour, mois, année ; `plafond_jour/mois/annee` sur `membres_famille`, vide = pas de plafond).
  - Plafond atteint : **carte verrouillée**. L'écran affiche le plafond, la consommation et la date de déblocage.
- **Carte client prépayé** :
  - **Achat** = une vente + un crédit de N sachets sur la carte, **sans sortie de stock**.
  - **Retrait** à la caisse : scan de la carte, affichage du solde, saisie de la quantité, débit du compte, puis bon QR imprimé et scan à l'usine.
  - **Solde en sachets, prix figé** (600 sachets restent 600 sachets si le prix change).
  - Relevé du compte : achats, retraits, solde.
- **Liaison d'une carte pré-imprimée ↔ titulaire : ABANDONNÉE (décision du 2026-11-25).** Les cartes sont uniquement **générées dans l'application** depuis le client ou le membre (voir « Génération et impression » ci-dessous). La carte prépayé est la carte **client** (`cartes.type = 'client'`).
- **Carte perdue** : désactivation, nouvelle carte, transfert du solde (`remplacee_par`).
- **Génération et impression des cartes** (FAIT le 2026-11-15, voir § 4.3) :
  - bouton « Générer la carte » devant chaque client et chaque membre ;
  - numéro de **12 chiffres**, sans lettre ni tiret (ni dans le code-barres ni en clair), aléatoire avec chiffre de contrôle, **unique pour toutes les cartes** ;
  - nom imprimé par le système ;
  - **deux modèles** : client (bleu) et famille (orange), d'après les maquettes de `public/images` ;
  - impression sur **carte PVC** : un PDF avec 2 pages au format carte (85,6 × 54 mm) par carte, la face code-barres + nom puis l'autre face ;
  - **impression en lot** : plusieurs clients ou membres sélectionnés donnent un seul PDF avec toutes les cartes à la suite ;
  - code-barres Code 128 dessiné **sur le serveur en SVG avec bwip-js** (aucun site externe).
- **Famille = de simples membres** : **pas de table `familles`**, une table `membres_famille`, une carte par membre. Gestion des membres et de leurs cartes : **admin seulement**.
- **Cartes client** : générées et imprimées par **admin et gestionnaire**.
- **Texte de la carte famille** (maquette modifiée) : « NOM DU MEMBRE » au lieu de « NOM DE LA FAMILLE », et « Carte personnelle. En cas de perte, merci de nous contacter. » au lieu de « Valable pour les membres du foyer… ».
- **Lecteur AQ-2210** (USB, se comporte comme un clavier QWERTY) : laissé sur USA.
  - Le champ de scan convertit `&é"'(-è_çà` → `1234567890`. Exemple testé : `8901111048351` arrive en `_çà&&&&à'_"(&`.
  - Numéro inconnu après conversion : la caisse affiche « carte inconnue ».

### 5.6 Application mobile de scan (Ionic + Vue, modèle `revendeur/`)

- Réservée au profil **usine** (décision du patron, 2026-11-26 ; le magasinier n'y a pas accès). Le **gestionnaire** y aura accès fonctionnalité par fonctionnalité (à décider pour chacune). Même authentification JWT que l'app revendeur.
- **Écrans** :
  - Connexion ;
  - **Scanner** : caméra QR, ou saisie manuelle du code ;
  - **Détail du bon** : origine, client ou personne, dû, déjà enlevé, reste. Quantité proposée = le reste, modifiable vers le bas ;
  - **Tournée** : départ, puis quantités ramenées au retour ;
  - **Retour simple** ;
  - **Mes opérations** : historique du jour avec le statut de chaque opération.
- **Revendeurs, à intégrer dans l'application de scan (demande de l'utilisateur, 2026-11-26)** : l'usine ne doit pas être obligée d'aller sur le web.
  - **Chargement du revendeur** : scan du bon du revendeur → « Charger N sachets (X + bonus Y) », en totalité, sans modifier les quantités (mêmes règles que la page web « Revendeurs du jour », Étape 1 bis F3 ; service `journeeRevendeur.charger`).
  - **Retour du soir du revendeur** : la **même chose que l'écran web de l'Étape 1 bis F7** — liste des journées clôturées sans retour (y compris des jours précédents), chargé / bonus / vendu / doit ramener / argent, saisie **à l'aveugle** du ramené et du bonus ramené, « bonus correct » ou « manque de N », calcul en direct du manque, de la dette et du surplus, confirmation, puis stock remis, bon clôturé, journée « Retour fait » (service `journeeRevendeur.enregistrerRetour`, routes API à ajouter pour le magasinier et le gestionnaire).
- **Décisions du 2026-11-26 pour l'Étape 2** :
  - **application séparée** `usine/` (pas intégrée à l'application revendeur) — nommée **« BAMTI Usine »** (identifiant `com.bamti.usine`), décision du 2026-11-26 ; projet Ionic 9 + Vue créé par l'utilisateur avec le modèle **à onglets en bas** (l'application revendeur a un menu latéral) ; les routes du serveur gardent le préfixe `/api/scan/` ;
  - **décisions de la fonctionnalité 4 (2026-11-26)** :
    - **pas de connexion hors ligne** : la première connexion demande Internet (l'usine a une connexion installée par le directeur) ; ensuite la session (jeton) reste 7 jours ; les opérations hors ligne prévues (retrait / retour de bons, production, pertes) restent possibles une fois connecté (fonctionnalité 8) ;
    - **changement du mot de passe** dans l'application, **en ligne obligatoire**, route `POST /api/scan/auth/change-password` (mêmes règles que le web ; la route web ne sert pas car elle utilise la session du navigateur) ; le mot de passe change pour le compte entier ;
    - **lecteur de QR** : ML Kit avec **modèle intégré** (lecture sans Internet dès l'installation) ; bouton **lampe** et **vibration** à la lecture ; saisie manuelle du numéro toujours possible ;
    - **onglets** : Accueil (stock du moment, mes opérations) · Scanner · Revendeurs (gestionnaire en lecture) · Stock (production, pertes, inventaire) · Moi (mot de passe, déconnexion) ; affichés selon les droits renvoyés à la connexion ;
  - **utilisateurs** : profil **usine** ; **gestionnaire** : consulter un bon, mes opérations, et **en secours** production, pertes et inventaire ; **pas de sortie de sachets** pour le gestionnaire (retrait, retour de bon, chargement et retour du soir des revendeurs = usine seule) ; magasinier et admin : non ;
  - **hors ligne** : retrait et retour des bons clients, production et pertes possibles hors ligne (file d'attente, uuid, anomalie en cas de conflit) ; **en ligne obligatoire** pour le chargement et le retour du soir des revendeurs (ils créent la dette / ferment la journée) et pour l'inventaire (comparaison au stock du serveur) ;
  - **anomalies** : traitées par l'**admin** dans la page web « À vérifier » (délai proposé : 48 h) ;
  - **encore ouvert** : routeur 4G ou Wi-Fi à l'usine (à voir avec le patron).
  - **Découpage** : 1. connexion + routes API des bons ; 2. routes API revendeurs ; 3. routes API production / pertes / inventaire ; 4. projet `usine/` + lecteur QR ; 5. écrans scanner, détail du bon, mes opérations ; 6. écrans revendeurs ; 7. écrans production / pertes / inventaire ; 8. mode hors ligne ; 9. anomalies dans « À vérifier » ; 10. ajout au déploiement global.
- **Lecture** : plugin Capacitor **ML Kit Barcode Scanner**.
- **Hors ligne** :
  - Si le serveur ne répond pas en 4 à 5 s, l'opération est validée localement puis envoyée au retour du réseau.
  - Statuts : **Envoyé**, **Sur le téléphone**, **Anomalie**.
  - Uuid par opération (anti-doublon).
  - Copie locale des bons ouverts : bloque un bon soldé localement.
  - Conflit (même bon enlevé deux fois hors ligne) : l'opération est acceptée et marquée en anomalie, jamais effacée.
  - Compteur « N opérations en attente » toujours visible ; ~~déconnexion bloquée tant qu'il en reste~~ → **remplacé le 2026-11-26** : déconnexion **toujours possible** (pause), les opérations partent au nom de leur auteur au retour du réseau (voir F8).
  - `date_operation` = heure du scan, `date_reception` = heure d'arrivée sur le serveur.
- Un routeur 4G ou un Wi-Fi à l'usine éviterait la plupart des cas hors ligne.

### 5.7 Modèle de données

`stock_sachet_entrees` (production) reste. `stock_sachet_sorties` n'est plus alimentée après la bascule (elle garde l'historique).

| Table | Rôle | État |
|---|---|---|
| `bons_enlevement` | Un bon par source (code, origine_type, origine_id, id_client, id_carte, beneficiaire, quantite_due, quantite_enlevee, statut) | **Créée (Étape 0)** |
| `mouvements_stock` | Tout mouvement physique (uuid, type, quantite, id_bon, id_tournee, id_user, source web/mobile, date_operation, date_reception, anomalie, motif) | **Créée (Étape 0)** |
| `inventaires` | Comptages (date, stock_compte, stock_calcule, ecart, id_user, observation) | **Créée (Étape 0)** |
| `tournees` | Feuille de livraison (code, type commande/réservation, date, chauffeur, statut préparée/partie/rentrée) | À créer (Étape 3) |
| `tournee_lignes` | Bons d'une tournée (id_tournee, id_bon, quantite_chargee, quantite_ramenee) | À créer (Étape 3) |
| `membres_famille` | Membres (nom, prénom, téléphone, actif, plafond_jour/mois/annee) | **Créée (Étape 4, impression)** |
| `cartes` | Cartes (numero 12 chiffres, type `client`/`famille`, id_client, id_membre, solde_sachets, actif, remplacee_par, motif/date de désactivation) | **Créée (Étape 4, impression)** |
| `carte_mouvements` | Relevé (id_carte, type crédit/débit/transfert, quantite, id_vente, id_bon, id_user, date) | À créer (Étape 4) |

À vérifier à l'Étape 1 : la conception prévoit le type de mouvement « dotation famille ». Le modèle actuel `mouvement_stock.js` n'a que `enlevement`, `retour`, `perte`, `ajustement`. Il faut décider d'ajouter `dotation` ou de passer par `origine_type` du bon.

### 5.8 Mise en service (bascule à date fixe)

1. **Inventaire initial** la veille : comptage saisi comme ajustement, point de départ du nouveau stock.
2. **Achats payés non retirés** : pour les clients connus, on crée un bon avec le reste dû.
   - **RAPPEL (décision du 2026-11-25)** : les **réservations créées avant la bascule et pas encore livrées** (`reservations.is_livre = 0`) n'ont pas de bon. **Les traiter toutes AVANT de déployer** : soit les livrer (« Marquer livrée ») avec l'ancien système, soit leur créer un bon (origine `reservation`) au moment de la bascule. Le rappeler à l'utilisateur quand on arrive au point 30 de la liste. **Mise à jour (2026-11-27, Étape 3 F4)** : le script `node scripts/bonsReservationsNonLivrees.js` (point 4 de la procédure globale) leur crée leur bon le jour de la bascule (non livrées, sans bon, vente toujours existante) : plus rien à faire à la main.
3. À partir de la date de bascule : ventes, commandes, réservations, tickets et revendeurs créent un bon au lieu d'une sortie de stock.
4. Formation du caissier, du gestionnaire, de l'**usine** et des revendeurs. Afficher la règle « aucun sachet ne sort sans scan ». **Créer les comptes « usine ».**
5. Inventaire hebdomadaire pendant les premières semaines.

Le document disait « chaque étape est utilisable seule, une source non passée aux bons garde l'ancien retrait ». **Décision ultérieure (2026-10-31) : pas de réglage par source, tout est déployé ensemble à la fin.**

### 5.9 Plan de réalisation

- **Étape 0 — Préparation (FAITE le 2026-10-31)**
  - Tables `bons_enlevement`, `mouvements_stock`, `inventaires` ; modèles ; service `services/stockEau.js` (`creerBon`, `trouverBon`, `annulerBon`, `enlever`, `retourner`, `enregistrerPerte`, `enregistrerInventaire`, `calculerStocks`).
  - Permissions `stock.scanner` (gestionnaire, magasinier), `stock.inventaire` et `stock.perte` (admin, gestionnaire).
  - Test `scripts/testStockEau.js` (inclus dans `npm test`). L'ancien système n'est pas touché.
- **Étape 1, fonctionnalité 1 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** :
  - interrupteur unique `server/config/stock.js` (`bonsActifs`, `false` en production jusqu'à la bascule) ;
  - `venteController.js` (`sortieOuBonVente`) : avec `bonsActifs: true`, une vente (usine **et** livrer, admin et caissier) crée un bon au lieu d'une sortie de stock ; le message affiche le numéro du bon ;
  - annulation : vente avec bon → bon annulé, aucune restitution ; **refusée si des sachets sont déjà retirés** (faire d'abord le retour) ; vente sans bon (ancien système) → restitution comme avant, quel que soit l'interrupteur ;
  - tests : bloc « stock réel » dans `tests/serveur/ventes.test.js`. `tests/setup/env.js` remet `bonsActifs` à `false` au début de chaque fichier de test (les tests ne dépendent pas de la valeur de `config/stock.js`).
- **Étape 1, fonctionnalité 2 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** :
  - reçu de vente (`public/js/recu-vente.js`) : cadre « Bon d'enlèvement » à gauche des totaux, avec QR + code en clair + sachets (dus / retirés / reste, ou « ENTIÈREMENT RETIRÉ ») ;
  - **QR sur la copie client seulement** ; la copie caissier garde le numéro sans QR ; vente sans bon → reçu inchangé ;
  - QR dessiné par le serveur (bwip-js, `stockEau.qrCodeSVG`) : `GET /ventes/bon-qr/:code` (droit `ventes`) ; il ne contient que le code ;
  - listes `/ventes/index` et `/ventes/index/caissier` : bon de chaque vente en une requête (`ventesAvecMontantsEtBon`) ;
  - message de confirmation d'une vente avec bon : bouton « Imprimer le reçu » (pas d'ouverture automatique).
- **Étape 1, fonctionnalité 3 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** :
  - écran web `/retrait/index` (`controllers/retraitController.js`, `views/retrait/index.ejs`, `routes/retrait.js`), droit `stock.scanner` **étendu à l'admin** (admin, gestionnaire, magasinier) ;
  - saisie du code (main, espaces/tiret, lecteur AZERTY) → détail du bon (origine, client, dû, retiré, reste, statut) + historique des mouvements ;
  - retrait : quantité proposée = reste, modifiable vers le bas ; uuid caché par formulaire (double envoi compté une fois) ; bon soldé / annulé / inconnu refusé ;
  - **retour sur le web aussi** (au plus ce qui a été retiré, motif facultatif) : nécessaire pour pouvoir annuler une vente déjà retirée ;
  - « Mes retraits du jour » ; aucun blocage si le stock calculé est insuffisant (l'inventaire corrigera) ;
  - menu Stocks → Sachets → « Retrait de sachets » **affiché seulement si `bonsActifs` est vrai** (nouvelle option `si` dans `config/menu.js` / `utils/menu.js`) ;
  - tests : `tests/serveur/retrait.test.js` + `/retrait/index` dans `pages.test.js`.
- **Étape 1, fonctionnalité 4 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : correction des réservations (`reservationController.js`).
  - avant la bascule : la création ne bouge pas le stock ; **« Marquer livrée » fait la sortie** (rattachée à la vente) ; refusée si déjà livrée ou si la vente a été annulée ;
  - après la bascule : la création fait un **bon `reservation`** (bénéficiaire = nom de la réservation, client Anonyme id 1) ; le numéro et l'état du bon sont affichés dans les 4 pages (partial `views/partials/bon_reservation.ejs`, placé dans une cellule existante car les impressions lisent les colonnes par position) ;
  - **« Marquer livrée » refusé tant que le bon n'est pas entièrement retiré** (option « Refuser » choisie) ; ne fait alors aucune sortie ; une réservation sans bon (créée avant la bascule) fait encore la sortie ;
  - `venteController.annuler` : la vente d'une réservation retrouve le bon de la réservation ; sans bon, on restitue **seulement ce qui est réellement sorti** (rien si non livrée). Les autres ventes gardent l'ancienne règle ;
  - **Bon de réservation imprimé** (bouton 🖨 des pages Réservations et Non livrées) : cadre QR + numéro + sachets à retirer, « À présenter au magasin pour la sortie des sachets » (`public/js/bon-qr.js`) ; impression lancée après chargement de la page (sinon le QR sort vide) ; réservation sans bon → papier inchangé (proposition de l'utilisateur du 2026-11-25) ;
  - tests : `tests/serveur/reservations.test.js`.
- **Étape 1, fonctionnalité 5 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : les 3 chiffres du stock.
  - **un seul calcul partout** : `stockSachetController.calculerStock()` (menu, page Production, Statistiques) renvoie le **physique** de `stockEau.calculerStocks()`, qui inclut retraits, retours, pertes et ajustements (avant, ils étaient ignorés) ; identique à l'ancien calcul tant qu'il n'y a aucun mouvement ;
  - `stockEau.detailStocks()` : physique / engagé / disponible + détail (entrées, sorties ancien système, mouvements par type, engagé par origine) ;
  - page Stocks → Sachets → Production : 3 cartes + « D'où vient le stock physique » + « Sachets vendus pas encore retirés » + alerte rouge si disponible négatif — **seulement si `bonsActifs`** ;
  - menu (tous les profils) : « Stock d'eau : X » + « Disponible : Y » (rouge si négatif) **seulement si `bonsActifs`** (`middleware/sessionUser.js`, `partials/menu.ejs`) ;
  - le lien « Voir les bons non soldés » sera ajouté avec la fonctionnalité 6 ;
  - tests : bloc « stock réel » dans `tests/serveur/stock.test.js`.
- **Étape 1, fonctionnalité 6 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : liste des bons non soldés.
  - page `/bons/index` (`controllers/bonController.js`, `views/bons/index.ejs`, `routes/bon.js`), nouveau droit **`stock.bons`** (admin, gestionnaire, magasinier) ; menu Stocks → Sachets → « Bons non soldés » (si `bonsActifs`) + lien depuis la carte « Stock engagé » ;
  - onglet **Par bon** (n° → lien écran Retrait, date, ancienneté en couleur, origine, client/bénéficiaire, téléphone du client ou de la réservation, dû, retiré, reste) et onglet **Par client** (nb bons, total, plus vieux bon ; client Anonyme regroupé par nom du bénéficiaire) ;
  - filtres : recherche (nom, téléphone, n° de bon), origine, ancienneté (7 / 30 jours et plus) ; total filtré + total général (= stock engagé) ; bouton « Imprimer la liste » ;
  - seuils de couleur dans `config/stock.js` : `ancienneteOrange: 7`, `ancienneteRouge: 30` ;
  - tests : `tests/serveur/bons.test.js` + `/bons/index` dans `pages.test.js`.
- **Étape 1, fonctionnalité 7 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : pertes et casse.
  - page `/pertes/index` (`controllers/perteController.js`, `views/pertes/index.ejs`, `routes/perte.js`) ; menu Stocks → Sachets → « Pertes et casse » (si `bonsActifs`) ;
  - saisie : quantité + motif dans une liste (percés/éclatés, mauvaise soudure, eau trouble, casse au chargement, Autre → précision obligatoire) ; date = date de saisie (pas d'antidatage) ; uuid anti double envoi ; **refus si quantité > stock physique** (contrôle dans l'écran, pas dans le service : la future app hors ligne doit pouvoir enregistrer) ;
  - historique par période (mois en cours par défaut), total et total par motif ;
  - **droits : saisie admin + gestionnaire (`stock.perte`), annulation admin seul (`stock.perte.annuler`)** ;
  - annulation : `stockEau.annulerPerte` crée un mouvement inverse (type `perte`, quantité positive) avec **nouvelle colonne `mouvements_stock.id_mouvement_annule` (UNIQUE)** ; la perte reste visible « Annulée » ; motif obligatoire ; une seule annulation ;
  - **SQL (fin de `commandes.txt`) : exécuté sur `bamti_test`, À EXÉCUTER sur `bamti_gestion`** (sinon les pages qui lisent `mouvements_stock` échouent) ;
  - tests : `tests/serveur/pertes.test.js` + `/pertes/index` dans `pages.test.js`.
- **Étape 1, fonctionnalité 8 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : inventaire.
  - pages `/inventaires/index` (comptage + historique) et `inventaires/confirmer` (`controllers/inventaireController.js`, `routes/inventaire.js`) ; menu Stocks → Sachets → « Inventaire » (si `bonsActifs`) ; droit `stock.inventaire` **admin + gestionnaire** (décidé) ;
  - **saisie en deux temps** : A) comptage « à l'aveugle » (stock calculé non affiché) → B) confirmation (compté / calculé / écart en couleur) → « Valider » (écart = ajustement, le physique devient le comptage, `stockEau.enregistrerInventaire`) ou « Recompter » (rien n'est enregistré) ;
  - si le stock calculé a changé entre la confirmation et la validation (retrait, production) : rien n'est enregistré, la confirmation est réaffichée avec le nouvel écart ;
  - double clic sur « Valider » : un seul inventaire (uuid mémorisé dans la session) ;
  - **pas d'annulation** : une erreur se corrige en refaisant un inventaire ;
  - historique par période (90 jours par défaut), total des écarts, rappel « dernier inventaire il y a N jours » (orange au-delà de `rappelInventaireJours: 7`, `config/stock.js`) ;
  - tests : `tests/serveur/inventaires.test.js` + `/inventaires/index` dans `pages.test.js`.
- **ÉTAPE 1 TERMINÉE (fonctionnalités 1 à 8), le 2026-11-25. `npm test` : tous les tests passent (confirmé par l'utilisateur).**
- **Étape 1 — Serveur, bons et stock réel (web)** : bon créé à la vente usine (annulation → bon annulé) ; QR sur le reçu caissier ; écran web « Retrait » (secours + tests) ; correction des réservations ; page Stock d'eau à 3 chiffres ; liste des bons non soldés ; pertes ; inventaire.
- **Étape 1 bis — Journée du revendeur (À FAIRE, AVANT l'Étape 2)** : demande du matin, chargement (+ bonus), clôture dans l'application avec remise d'argent (circuit caissier), retour des sachets et dette en sachets, envoi automatique. Voir § 5.10.
- **Étape 2 — App mobile de scan** : routes API (connexion, lecture de bon, enlèvement/retour avec uuid, bons ouverts, sync) ; projet Ionic + Vue ; écrans ; hors ligne ; page web Anomalies ; bascule de la vente usine. **+ revendeurs : chargement par scan du bon et retour du soir (comme l'écran web F7 de l'Étape 1 bis), voir § 5.6.**
- **Étape 3 — Tournées, réservations, tickets, ventes revendeurs** : tables `tournees` / `tournee_lignes` ; bon à la validation de commande ; tournée + QR ; écrans Tournée départ / retour ; rechargement d'un bon ouvert ; QR tickets. (Les ventes revendeurs ne passent plus par l'Étape 3 : voir Étape 1 bis.)
- **Étape 4 — Cartes** : tables `membres_famille`, `cartes` (faites), `carte_mouvements` ; gestion des membres (faite) ; impression et carte perdue (faites) ; lecture à la caisse (conversion AZERTY) ; famille (statistiques + plafonds + verrou) ; prépayé (achat → crédit, retrait → débit + bon) ; relevé ; carte perdue.

**Décisions encore ouvertes** (fin du document) :
- Date de bascule et date de l'inventaire initial.
- Comment recenser les achats payés non retirés à la bascule ?
- ~~Qui saisit une perte : gestionnaire seul, ou admin aussi ?~~ **Décidé le 2026-11-25 : admin + gestionnaire ; annulation par l'admin seul.** **Ajustement / inventaire : admin + gestionnaire (décidé le 2026-11-25), pas d'annulation, on refait un inventaire.**
- Qui traite les anomalies de synchronisation, et sous quel délai ?
- Code PIN ou limite par retrait pour les cartes prépayées à gros solde ?
- Routeur 4G ou Wi-Fi à l'usine ?
- Plafond famille atteint : refus définitif, ou déblocage exceptionnel par l'admin ?

### 5.10 Étape 1 bis — La journée du revendeur (décisions du 2026-11-25)

**Contexte** : le revendeur est un **agent de l'entreprise**. Chaque matin il prend des sachets, part les vendre en ville et revient le soir. Il a droit à un **bonus** de sachets gratuits (en pratique 2 par tranche de 50) qu'il vend pour lui et dont **il garde l'argent** : le bonus ne sert **qu'à la gestion du stock**, il n'apparaît jamais dans ses ventes. Aucune notion de bonus n'existait dans le code (vérifié).

**Règle d'or conservée : tout passe par un bon d'enlèvement**, y compris pour le revendeur (proposition de l'utilisateur, 2026-11-25). Pas de bon chargé, pas de sortie de stock, pas de vente.

**1. Le matin : la demande**
- Le revendeur déclare dans l'application combien de sachets il veut (ex. 1 000). C'est une **demande**, pas encore un bon.
- Téléphone en panne : le gestionnaire (ou l'usine) saisit la demande sur le web pour lui.

**2. Validation de la demande (web) : ADMIN ou GESTIONNAIRE**
- Il valide la demande (quantité ajustable) et saisit le **bonus** (champ libre, ex. 40, **aucun calcul automatique**).
- **Un seul bon d'enlèvement** est alors créé (nouvelle origine « revendeur ») pour le **total** (1 000 + 40 = 1 040). La **séparation demande / bonus est gardée dans la journée du revendeur**, pas dans le bon (un seul papier / QR, un seul scan au magasin).
- L'application affiche « Demande validée — Bon n° … » avec le **QR** à présenter au magasin. Les ventes restent **bloquées**.

**3. Le chargement à l'usine : USINE seule**
- Il scanne ou tape le numéro du bon et **valide le chargement tel quel : il ne modifie jamais les quantités**.
- S'il ne peut pas tout donner (ex. seulement 938 disponibles) : **pas de bouton dans le logiciel**, il prévient le gestionnaire / l'admin **de vive voix ou par téléphone** ; le gestionnaire ou l'admin **modifie le bon** (ex. 900 + 38) et le **revalide** ; le magasinier valide alors le chargement.
- Un bon ne peut être modifié **que tant qu'il n'est pas chargé** ; une fois chargé, il est figé jusqu'au retour du soir.
- **Le stock sort du total du bon** au chargement (retrait du bon, Étape 1). Avant la bascule (`bonsActifs: false`) : aucun bon, la journée revendeur fonctionne sans toucher au stock (comme les ventes).
- L'application affiche « Chargé : 900 — reste à vendre : 900 » : **les ventes s'ouvrent**.
- **Un seul chargement par jour pour l'instant**, mais la structure doit permettre **plusieurs chargements par jour** plus tard sans tout refaire (une journée revendeur → N chargements / bons).

**4. Pendant la journée : les ventes**
- Le revendeur ne saisit que les ventes des **sachets de l'entreprise** (jamais le bonus, qu'il vend librement et dont il garde l'argent).
- **Ventes bloquées tant que le bon n'est pas chargé** au magasin (la simple validation de la demande ne suffit pas).
- **Ventes limitées à la quantité chargée** (hors bonus) : l'application affiche le **reste à vendre**, qui diminue à chaque vente.
- **Envoi automatique** (n'existe pas aujourd'hui, vérifié : seulement un badge en ligne / hors ligne) : dès que la connexion revient, puis régulièrement tant qu'il y a du réseau. On **garde le bouton « Synchroniser »** (envoi forcé) **et** un bouton **« Clôturer »** séparé.

**5. La clôture : écran « Clôturer ma journée » dans l'application** (le revendeur n'a pas accès au web)
- À faire **une fois arrivé à l'usine** (à répéter en formation : ne jamais clôturer en route).
- Exige Internet : dernière synchronisation de tout ce qui reste sur le téléphone, sinon clôture impossible.
- Résumé (lecture seule) : chargé (+ bonus), vendu, argent encaissé.
- **Remise de l'argent, comme le caissier** : choix de la personne (**gestionnaire ou admin** actifs) + montant remis prérempli avec **l'argent réellement encaissé** (ses versements du jour, pas le prix de tout ce qu'il a vendu : les ventes à crédit restent suivies client par client) ; montant inférieur → **commentaire obligatoire**.
- Message de confirmation : « Après la clôture, vous ne pourrez plus rien faire pour aujourd'hui ».
- **Après la clôture, plus rien pour ce jour** : ni vente, ni encaissement d'une ancienne dette d'un client, ni demande. Toute vente arrivant pour cette date est refusée. Tout reprend le lendemain.
- À la clôture, **ses ventes et versements du jour sont validés automatiquement** (ce que fait aujourd'hui l'admin dans Revendeurs → Synchroniser, qui devient une **page de suivi**) et la **remise** est créée.
- La remise arrive sur **« Caisse → Recevoir »** (web) de la personne choisie, qui **accepte** ou **refuse**. L'application affiche « Journée clôturée » et le **statut de la remise** (En attente / Reçue / Refusée). Remise refusée → le revendeur peut la **renvoyer** depuis l'application ; remise en attente → il peut l'**annuler** (identique au caissier, décidé). Seules actions encore possibles après la clôture.
- Vérifié : un versement revendeur validé est enregistré **au nom du revendeur** (`syncRevendeurController.js`, `id_user: rev.id_user`) et le circuit de caisse calcule l'encaissé par personne et par date (`services/caisse.js`, `montantEncaisse`) → il fonctionne, à condition de **valider les ventes à la clôture** et d'**ajouter le profil revendeur** aux profils qui clôturent / remettent (`config/caisse.js`, destinataires : gestionnaire, admin).

**6. Le soir : le retour des sachets (web) : USINE seule — seulement si la journée est clôturée**
- **Sachets** : le logiciel connaît chargé et vendu ; on saisit le **ramené**. Manque (chargé − vendu − ramené > 0) → **dette en sachets** du revendeur pour cette date. Surplus → **simple anomalie à vérifier** (pas de crédit).
- **Bonus : aucun calcul.** On saisit le **bonus ramené**, puis on indique **« Bonus correct »** ou **« Manque sur le bonus : N sachets »** → ce manque s'ajoute à la **dette**.
- Les sachets et le bonus ramenés **rentrent dans le stock** (retour sur le bon, Étape 1), puis le bon passe à un **nouvel état « clôturé »** : plus rien n'y est retirable et son reste ne compte plus dans le stock engagé (la journée est finie).

**Rôles** :

| Action | Qui |
|---|---|
| Demande | Revendeur (application) ; en secours gestionnaire ou usine (web) |
| Valider la demande, saisir le bonus, créer et modifier le bon | **Admin, gestionnaire** |
| Valider le chargement (sans modifier les quantités) | **Usine seule** (2026-11-26) |
| Retour du soir | **Usine seule** (2026-11-26) |
| Accepter la remise d'argent | Celui que le revendeur a choisi (gestionnaire ou admin) |
| Clôture de secours | Gestionnaire, admin |

**Modifications SQL prévues** (fonctionnalité 1) : `bons_enlevement.origine_type` + `revendeur` ; `bons_enlevement.statut` + `cloture` ; tables de la journée revendeur.

**7. Téléphone en panne : trois niveaux**
- a) **Prévenir** : envoi automatique (point 4) → presque tout est déjà sur le serveur.
- b) **Cas normal** : il se connecte sur **un autre téléphone** (l'application recharge déjà depuis le serveur tout ce qui a été envoyé) et clôture normalement. Seules les ventes jamais envoyées sont perdues.
- c) **Aucun téléphone** : **clôture de secours par le gestionnaire** sur le web, avec seulement ce qui est sur le serveur, **commentaire obligatoire**, journée marquée « clôturée par le gestionnaire » pour vérification par l'admin ; ce qui n'est ni ramené ni dans les ventes envoyées devient une dette.

**8. En suspens** : **remboursement des dettes de sachets** (en argent ? en sachets ?) → l'utilisateur doit en discuter avec le patron. Pour l'instant on **enregistre et on affiche** les dettes, sans mécanisme de remboursement.

**9. Déploiement** : nouvelle version obligatoire de l'application revendeur (l'ancienne est encore en phase de test, pas de données réelles à préserver).

**Découpage de l'Étape 1 bis** (dans l'ordre) : 1. données et règles ; 2. envoi automatique (application) ; 3. page web « Revendeurs du jour » (validation, modification, demande de secours, chargement) ; 4. le revendeur dans le circuit de caisse ; 5. routes API de la journée (état, demande, clôture + remise, annuler / renvoyer, refus des ventes) ; 6. écrans de l'application (Ma journée, ventes bloquées / limitées, Clôturer) ; 7. retour du soir (web) ; 8. clôture de secours ; 9. suivi (page de suivi, dettes, anomalies) ; 10. déploiement.

- **Fonctionnalité 1 — FAITE le 2026-11-25 (non commitée, tests écrits non lancés)** : données et règles.
  - SQL (fin de `commandes.txt`, section « Étape 1 bis ») : `bons_enlevement` origine `revendeur` + état `cloture` ; tables `journees_revendeur`, `chargements_revendeur`, `retours_revendeur`. **Exécuté sur `bamti_test`, À EXÉCUTER sur `bamti_gestion`.**
  - modèles `JourneeRevendeur`, `ChargementRevendeur`, `RetourRevendeur` ; service **`services/journeeRevendeur.js`** : `demander` (jour même, uuid anti-doublon, une seule demande active par jour), `modifierDemande` / `annulerDemande` (revendeur, tant que non validée), `valider` (admin/gestionnaire : quantité + bonus → bon du total), `modifier` / `annuler` (avant chargement, le bon suit / est annulé), `charger` (bon retiré en totalité, par id ou numéro de bon), `etat` / `vendu` (reste à vendre = chargé hors bonus − ventes `ventes_tmp` du jour), `verifierVente` (refus : pas chargé, clôturée, au-delà du reste), `enregistrerRetour` (après clôture : dette = manque sachets + manque bonus saisi, surplus = anomalie, sachets remis en stock sur le bon puis bon « clôturé », journée « controlee ») ;
  - `stockEau` : `modifierQuantiteBon`, `cloturerBon` ; un bon `revendeur` ne se retire que par `charger` (en totalité, option `chargementRevendeur`) et ne reçoit de retour que par le retour du soir (option `retourRevendeur`) ; bon `cloture` refusé au retrait et au retour ; écran Retrait : message au lieu des formulaires pour ces bons ;
  - la clôture (avec remise d'argent) arrive aux fonctionnalités 4 et 5 ; dans les tests elle est simulée ;
  - tests : `tests/serveur/journee-revendeur.test.js`.

- **Fonctionnalité 2 — FAITE le 2026-11-25 (non commitée ; tests de l'application lancés : 30 / 30 OK)** : envoi automatique (application revendeur).
  - `revendeur/src/services/envoiAuto.ts` : envoi **5 s après une saisie**, **au retour du réseau** (2 s), **au retour au premier plan**, **toutes les 5 minutes** tant qu'il reste quelque chose ; rien sans réseau, sans jeton ou sans file d'attente ; actif seulement quand le revendeur est connecté (arrêté à la déconnexion) ;
  - `dataStore.syncPendingData(token, { exclureClientsSansVente })` : **un seul envoi à la fois** (file d'envois) ; en automatique, un client sans vente reste sur le téléphone et le reste part (le bouton « Synchroniser » bloque et explique comme avant) ;
  - menu (`App.vue`) : bouton « Synchroniser » conservé + ligne discrète « ✓ Tout est envoyé — dernier envoi HH:MM » / « ⏳ N en attente » / « ⚠ Envoi impossible : … » (élément refusé tout de suite ; échec réseau seulement à partir de 2 de suite) ; aucune fenêtre pour l'envoi automatique ;
  - limite : l'envoi se fait tant que l'application est ouverte (Android ne permet pas simplement l'envoi application fermée) ;
  - pas de changement côté serveur ; tests : `revendeur/tests/unit/envoiAuto.spec.ts`.

- **Fonctionnalité 3 — FAITE le 2026-11-25 (non commitée ; tests lancés : `revendeurs-jour`, `pages`, `retrait` OK)** : page web « Revendeurs du jour ».
  - `/journees-revendeur/index` (`controllers/journeeRevendeurController.js`, `views/journees_revendeur/index.ejs`, `routes/journeeRevendeur.js`) ; menu Revendeurs → « Revendeurs du jour » (en premier) avec **pastille** : demandes à valider (admin), chargements à faire (magasinier), les deux (gestionnaire) (`utils/menu.js`, compteur `revendeursJour`) ;
  - droits : `journees_revendeur` (voir : admin, gestionnaire, magasinier), `journees_revendeur.valider` (admin, gestionnaire), `journees_revendeur.charger` (gestionnaire, magasinier), `journees_revendeur.demande` (gestionnaire, magasinier) ;
  - tableau : tous les revendeurs actifs (profil revendeur), demande, validé (+ bonus, n° de bon), chargé, vendu, reste à vendre, état de la journée ; jours passés en lecture seule ; chacun ne voit que les boutons de son rôle ;
  - actions : valider / modifier (fenêtre quantité + bonus, total du bon affiché), annuler (motif facultatif), demande de secours, charger (bouton de la ligne avec confirmation, ou **numéro du bon** scanné / saisi en haut de page → carte de confirmation, sans modifier les quantités) ;
  - **écran Retrait** : un bon de revendeur validé affiche « Valider le chargement (N) » (gestionnaire, magasinier), retour sur l'écran Retrait ensuite ;
  - actualisation automatique toutes les minutes (en pause pendant une saisie ou une confirmation) ;
  - tests : `tests/serveur/revendeurs-jour.test.js` + `/journees-revendeur/index` dans `pages.test.js`.

- **Fonctionnalité 4 — FAITE le 2026-11-26 (non commitée ; tests lancés : `caisse-revendeur`, `caisse`, `pages` 376 / 376 OK)** : le revendeur dans le circuit de caisse.
  - `config/caisse.js` : `DESTINATAIRES.revendeur = ['gestionnaire', 'admin']` (règles de caisse inchangées : clôture, remise, accepter / refuser / renvoyer, annuler, écart commenté, gestionnaire → admin) ;
  - encaissé du revendeur = ses versements du jour à son nom (`montantEncaisse`, vérifié) ;
  - « Caisse → Recevoir » : badge **« Revendeur »** à côté de l'expéditeur, colonne « Encaisseur » ; « Caisse → Suivi » : filtre **« Encaisseur »** (caissiers, gestionnaires, revendeurs, avec « (revendeur) ») ;
  - **décidé** : revendeur qui n'a **rien encaissé** → sa journée revendeur se clôture **sans remise d'argent** (« Rien à remettre aujourd'hui ») : **à coder en F5** (le service de caisse refuse toujours une clôture de caisse à 0 F) ;
  - à noter pour F5 / F9 : tant que la validation manuelle (Revendeurs → Synchroniser) existe, un admin pourrait valider des versements d'un jour déjà clôturé ; la validation automatique à la clôture (F5) et la page de suivi (F9) régleront ce point ;
  - tests : `tests/serveur/caisse-revendeur.test.js`.

- **Fonctionnalité 5 — FAITE le 2026-11-26 (non commitée ; `npm test` complet lancé : 664 / 664 OK)** : routes API de la journée.
  - **Synchronisation** (`/api/mobile/sync`) : chaque vente passe par `journeeRevendeur.verifierVente` (refus : pas chargée, clôturée, au-delà du reste à vendre) ; un versement daté d'une journée clôturée est refusé ; l'élément refusé reste sur le téléphone avec son motif ;
  - **routes directes désactivées** : `POST /api/mobile/ventes` et `POST /api/mobile/paiements` (écrivaient dans les tables officielles en contournant la journée ; l'application ne les utilisait pas) ;
  - **nouvelles routes** (`controllers/mobileJourneeController.js`, JWT, revendeur seulement, sa journée seulement) : `GET /api/mobile/journee` (état complet : demande, bon + QR SVG, chargé, vendu, reste à vendre, ventes ouvertes, encaissé, remise, argent chez moi, destinataires, journée oubliée), `POST|PUT|DELETE /journee/demande`, `POST /journee/cloturer` (`date` facultative pour une journée oubliée), `POST /journee/remise/annuler`, `POST /journee/remise/renvoyer` ;
  - **clôture** (`journeeRevendeur.cloturer`, tout ou rien) : demande non validée → annulée ; validée pas chargée → refus ; **validation automatique** des ventes et versements du jour (`services/validationRevendeur.js`, logique sortie de `syncRevendeurController`, que la page web réutilise) ; encaissé > 0 → clôture de caisse + remise (F4) ; encaissé = 0 → pas de remise ; journée `cloturee` avec `cloture_par`, `id_user_cloture`, `date_cloture`, `commentaire_cloture` (une **clôture de secours** sera donc toujours identifiable — demande de l'utilisateur) ;
  - **journée oubliée** : une journée précédente chargée et non clôturée **bloque la demande du jour** ; l'application peut la clôturer (`date` dans `/journee/cloturer`) ; le gestionnaire pourra le faire en secours (F8) ;
  - tests : `tests/serveur/mobile-journee.test.js` (17) ; `revendeur-sync.test.js` adapté (ses ventes du 5 et 6 janvier ont maintenant une journée chargée).

- **Fonctionnalité 6 — FAITE le 2026-11-26 (non commitée ; tests lancés : `journeeStore.spec.ts` 19 / 19 OK, contrôle de types OK)** : écrans de l'application revendeur.
  - `revendeur/src/stores/journeeStore.ts` : dernier état de la journée **gardé en mémoire** (localStorage, hors ligne) ; `decisionVente` (fonction pure : refus si état inconnu / autre jour, pas de demande, en attente de validation, validée pas chargée, clôturée ; sinon reste = **chargé − ventes du jour sur le téléphone**, envoyées ou non) ; `versementPermis` ; demande avec **uuid gardé jusqu'à confirmation** ; **clôture** : réseau obligatoire, écart sans commentaire refusé, **envoi de tout d'abord** (arrêt si un élément est refusé ou reste), puis appel au serveur ;
  - **« Ma journée »** (`HomePage.vue`, remplace l'Accueil ; menu « Ma journée ») : journée oubliée (bandeau rouge + « Clôturer cette journée ») ; pas de demande → saisie ; demandée → modifier / annuler ; validée → **QR + numéro du bon** ; chargée → **« Reste à vendre : N / chargé »**, vendu, encaissé, « Clôturer ma journée » ; clôturée → statut de la remise (en attente / reçue / refusée + motif), « Annuler la remise » / « Renvoyer l'argent » ; actualisation à l'ouverture, en tirant vers le bas, et chaque minute tant qu'on attend ; « Mon compte » en bas ;
  - **« Clôturer ma journée »** (`ClotureJourneePage.vue`, route `/cloturer?date=…[&renvoi=1]`) : résumé (chargé + bonus, vendu, encaissé, éléments encore sur le téléphone), destinataire, montant prérempli, commentaire si moins, « Rien à remettre aujourd'hui » si encaissé = 0, confirmation ; sert aussi au **renvoi** de la remise ;
  - **vente** (`ClientsPage.vue`) : « Reste à vendre : N » ou motif du blocage dans le formulaire, bouton désactivé, contrôle avant enregistrement ; **date de vente fixée à aujourd'hui** (lecture seule) ;
  - **versement** (`PaiementsPage.vue`) : refusé si la journée est clôturée ; **date fixée à aujourd'hui** (lecture seule : un versement compte dans la remise d'argent du jour) ;
  - à tester à la main sur le téléphone (voir la réponse de fin de F6).
  - **Correction après le test sur téléphone (2026-11-26)** : « Ma journée » et le résumé de clôture affichaient le **vendu** et l'**encaissé** du **dernier état reçu du serveur** (jamais rafraîchi après les envois) → 16 sachets / 5 600 F au lieu de 116 / 36 600 F (la vente échelonnée et ses versements manquaient à l'écran ; le serveur, lui, avait tout reçu, vérifié dans la base). Maintenant **calculés sur le téléphone** (`venduSurLeTelephone`, `encaisseSurLeTelephone` : tous les versements du jour, envoyés ou non, avec « dont N F pas encore envoyés » — c'est l'argent en poche) ; l'écart de la clôture se contrôle aussi sur le téléphone. **Sans connexion**, « Clôturer » est bloqué dès « Ma journée » et l'écran de clôture affiche un message clair + « Réessayer » au lieu de « Failed to fetch » et d'un résumé périmé (`services/http.ts` : `MESSAGE_SANS_CONNEXION`). Tests : `journeeStore.spec.ts` (23, dont le scénario réel du 26/11) et `http.spec.ts` (2).

- **Fonctionnalité 7 — FAITE le 2026-11-26 (non commitée ; tests lancés : `retour-revendeur` 13 / 13, `revendeurs-jour` OK)** : retour du soir sur le web.
  - écran `/journees-revendeur/retour/:id` (`views/journees_revendeur/retour.ejs`, `journeeRevendeurController.retourForm / retour`) ; nouveau droit **`journees_revendeur.retour`** (gestionnaire, magasinier ; **pas l'admin**) ;
  - bouton **« Retour »** sur la ligne d'une journée **clôturée** (même d'un jour précédent) ; bandeau **« Retours en attente »** (journées clôturées d'autres jours sans retour) ; la pastille du menu compte aussi les retours à faire (magasinier, gestionnaire) ;
  - écran : chargé (+ bonus), vendu, **doit ramener**, argent encaissé et état de la remise ; **champs vides** (comptage à l'aveugle) : sachets ramenés, bonus ramené, « Correct » ou « Il manque N » ; commentaire ; **calcul en direct** (manque sachets, manque bonus, dette, anomalie) ; confirmation ;
  - à l'enregistrement (`journeeRevendeur.enregistrerRetour`) : sachets + bonus ramenés remis en stock (si `bonsActifs`), bon « clôturé », journée « Retour fait » ; la ligne affiche « Ramené X + Y », badge **Dette** (rouge) ou **Anomalie** (orange) ;
  - **retour définitif** (pas de modification ; une erreur se signale en commentaire, le stock se corrige à l'inventaire, la dette sera revue avec le remboursement, en suspens) ;
  - **à reprendre dans l'application de scan (Étape 2)** : chargement et retour du soir des revendeurs pour l'usine (§ 5.6, demande de l'utilisateur) ;
  - tests : `tests/serveur/retour-revendeur.test.js`.

- **Fonctionnalité 8 — FAITE le 2026-11-26 (non commitée ; tests lancés : `secours-revendeur`, `journee-revendeur`, `revendeurs-jour` 75 / 75)** : clôture de secours.
  - écran `/journees-revendeur/secours/:id` (`views/journees_revendeur/secours.ejs`, `journeeRevendeurController.secoursForm / secours`) ; droit **`journees_revendeur.secours`** (admin, gestionnaire) ;
  - bouton **« Clôture de secours »** sur une journée **ouverte et chargée** ; bandeau **« Journées non clôturées »** (jours précédents restés ouverts avec un chargement fait) → lien vers la clôture de secours ;
  - écran : avertissement (seules les ventes envoyées sont connues, les autres seront refusées), chargé, vendu reçu, encaissé reçu, **heure du dernier envoi du téléphone** ; **motif obligatoire** ; argent : destinataire (par défaut soi-même), montant **au plus l'encaissé connu** (argent en plus → commentaire), commentaire si moins ; confirmation ;
  - service (`journeeRevendeur.cloturer`, `par: 'gestionnaire'`) : motif obligatoire, refus si rien n'est chargé (annuler la demande) ; journée `cloturee`, `cloture_par = 'gestionnaire'`, `id_user_cloture`, `commentaire_cloture` → badge **« Clôture de secours »** (rouge, motif en info-bulle) sur la ligne ;
  - **remise à soi-même → acceptée tout de suite** (l'argent est en main) ; remise à l'admin → en attente de sa réception ; l'argent reste rattaché à la journée du revendeur ;
  - ensuite : retour du soir possible (F7), demande du lendemain débloquée, vente arrivant pour ce jour refusée ;
  - les sachets vendus mais jamais envoyés apparaîtront en dette au retour : à régulariser avec le remboursement des dettes (en suspens) ;
  - tests : `tests/serveur/secours-revendeur.test.js`.

- **Fonctionnalité 9 — FAITE le 2026-11-26 (non commitée ; `npm test` complet lancé à la demande de l'utilisateur : 712 tests, 2 échecs corrigés puis les 2 fichiers concernés OK ; application : 55 / 55)** : suivi, dettes, vérifications.
  - SQL (fin de `commandes.txt`) : `retours_revendeur.anomalie_verifiee_par / _le / anomalie_commentaire`, `journees_revendeur.secours_verifie_par / _le / secours_commentaire`. **Exécuté sur `bamti_test`, À EXÉCUTER sur `bamti_gestion`.**
  - **« Suivi des revendeurs »** (`/revendeurs/sync`, menu renommé) : une ligne par journée (état, clôture de secours et qui, chargé + bonus, vendu, encaissé, remise et son état, retour et dette / anomalie), filtres revendeur et période (7 jours) ; **validation à la main supprimée**, sauf **rattrapage des anciennes données** (dates sans journée revendeur) par l'**admin** (`revendeurs.rattrapage`), **refusé pour toute date qui a une journée** ;
  - **« Dettes revendeurs »** (`/revendeurs/dettes`, `/revendeurs/dettes/:id`) : total par revendeur (jours, manque sachets, manque bonus, dette, dernière), détail par jour, période (90 jours), impression, note « remboursement pas encore géré » ;
  - **« À vérifier »** (`/revendeurs/verifier`, **admin seul**, `revendeurs.verifier`, pastille `aVerifier`) : anomalies de retour et clôtures de secours (qui, quand, motif, argent), « Marquer vérifiée » avec **commentaire obligatoire**, historique (20 dernières) ;
  - `controllers/suiviRevendeurController.js`, vues `revendeurs/suivi.ejs`, `dettes.ejs`, `dettes_detail.ejs`, `verifier.ejs` ;
  - piège corrigé : ne jamais passer une variable `error` (texte) à une page qui inclut `partials/header.ejs` (il attend une liste) → utiliser `erreur` ;
  - **les tests de l'utilisateur et les miens ne doivent pas tourner en même temps** : ils partagent `bamti_test` et la vident (cela a faussé une exécution le 2026-11-26) ;
  - tests : `tests/serveur/suivi-revendeur.test.js` ; `revendeur-sync.test.js` adapté (validation à la main = anciennes données sans journée).

- **Fonctionnalité 10 — FAITE le 2026-11-26 (non commitée ; test `verifier-base` 2 / 2)** : déploiement préparé.
  - **Décision (2026-11-26) : option B — on NE déploie PAS l'Étape 1 bis seule ; tout est déployé ENSEMBLE À LA FIN** (après les Étapes 2, 3 et 4).
  - **`server/scripts/verifierBase.js`** : compare les modèles du code à la base connectée et liste les tables / colonnes manquantes (`node scripts/verifierBase.js`, ou `NODE_ENV=test` pour `bamti_test` ; code de sortie 1 s'il manque quelque chose). Le 2026-11-26 : **tout est en place sur `bamti_gestion` et `bamti_test`** ;
  - **procédure « DÉPLOIEMENT GLOBAL »** en fin de `commandes.txt` : veille (synchroniser l'ancienne application, formation), sauvegarde, SQL dans l'ordre (a à h, puis i = sections des étapes suivantes, **à compléter**), contrôle par le script, code + `npm install`, `bonsActifs`, APK de production (**supprimer `revendeur/.env.local`**), anciennes données à valider, contrôles du premier jour, retour arrière ;
  - tests : `tests/serveur/verifier-base.test.js`.
  - **ajout du 2026-11-26** : le script contrôle aussi les **valeurs des listes (ENUM)** et signale le **mode non strict** de MySQL. Raison : sur `bamti_gestion` (MySQL non strict), le SQL « Nouveau profil usine » n'était pas passé et les comptes « usine » étaient enregistrés **avec un profil vide**, sans erreur. SQL passé sur `bamti_gestion` le 2026-11-26 et compte `malan` (n° 14) remis en « usine ».
- **ÉTAPE 1 BIS TERMINÉE (F1 à F10), le 2026-11-26.**
- **Correction « profil usine » — FAITE le 2026-11-26 (non commitée ; tests lancés : tous les fichiers touchés OK, + `usine-profil.test.js`)** :
  - SQL (fin de `commandes.txt`, section « Nouveau profil usine ») : `users.profil` + `usine`. **Exécuté sur `bamti_test`, À EXÉCUTER sur `bamti_gestion`** (sinon impossible de créer un compte usine) ; ajouté à la procédure de déploiement global ;
  - droits (`config/permissions.js`) : les droits de l'eau passent de magasinier à usine ; nouveaux droits « voir » / « saisir » : `stock_sachet` (voir : admin, gestionnaire, usine) / `stock_sachet.produire` (gestionnaire, usine) ; `stock.pertes` (voir) / `stock.perte` (saisir : gestionnaire, usine) ; `stock.inventaires` (voir) / `stock.inventaire` (saisir : gestionnaire, usine) ; `stock.scanner`, `journees_revendeur.charger` et `.retour` : **usine seule** ; `.demande` : gestionnaire, usine ; `stock.bons` et `journees_revendeur` (voir) : admin, gestionnaire, usine ; `accueil` et `mdp` : + usine ;
  - pages Production, Pertes et Inventaire : formulaire seulement pour qui peut saisir, sinon « Consultation » ; l'admin n'a plus l'écran Retrait (pour annuler une vente déjà retirée, l'usine fait d'abord le retour) ;
  - formulaire des utilisateurs : profil « Usine » ; libellés des connexions ; textes « magasinier » → « usine » (y compris l'application revendeur) ;
  - menus vérifiés : usine = Revendeurs du jour + Sachets (Production, Statistiques, Retrait, Bons non soldés, Pertes, Inventaire) ; magasinier = Matières + Matériel.

**Prochaine action** : proposer la **mise à jour des documents** (document de conception, version simple pour le patron, guide et cahier de tests de l'application revendeur) — l'utilisateur décide quand ; puis l'**Étape 2** (application de scan, avec le chargement et le retour du soir des revendeurs).

## 6. Où on en est (mis à jour le 2026-11-26)

- **Rien n'est commité depuis `c28e664`** (vérifié par `git status`). Tout le travail ci-dessous est dans les fichiers, **non commité**.
- **Fait, non commité, testé** :
  - cartes à code-barres (§ 4.3) et correction du tableau de bord sans vente ;
  - **Étape 1 complète (fonctionnalités 1 à 8)** du stock réel (§ 5.9) : `npm test` complet OK (confirmé par l'utilisateur) ;
  - **Étape 1 bis, fonctionnalités 1, 2 et 3** (§ 5.10) :
    - F1 données et règles (`services/journeeRevendeur.js`) : `journee-revendeur.test.js` 40 / 40 OK ;
    - F2 envoi automatique (application) : tests de l'application 30 / 30 OK ;
    - F3 page web « Revendeurs du jour » : `revendeurs-jour`, `pages`, `retrait` 397 / 397 OK.
- **Étape 1 bis F4** (circuit de caisse), **F5** (routes API de la journée), **F6** (écrans de l'application, + correction vendu / encaissé calculés sur le téléphone) **F7** (retour du soir, web), **F8** (clôture de secours) **F9** (suivi, dettes, à vérifier) et **F10** (script de contrôle de la base + procédure de déploiement global) : **faites et testées le 2026-11-26**. **Étape 1 bis terminée.**
- **Déploiement** : décision du 2026-11-26 = **tout ensemble à la fin** (après les Étapes 2, 3, 4) ; procédure « DÉPLOIEMENT GLOBAL » en fin de `commandes.txt`, à compléter.
- **Étape 2, fonctionnalité 1 — FAITE le 2026-11-26 (non commitée ; tests `scan-api` + API revendeur : 66 / 66)** : connexion et routes API des bons.
  - `POST /api/scan/auth/login` (usine, gestionnaire actifs ; jeton marqué `app: 'scan'`, 7 jours ; réponse : utilisateur + **liste des droits** utiles à l'application) ; `middleware/authScan.js` (`authScan` relit l'utilisateur en base à chaque appel, `exigerDroit(perm)` avec `config/permissions.js`) ; nouveau droit **`scan.consulter`** (usine, gestionnaire) ;
  - **correction de sécurité** : `middleware/authJwt.js` (application revendeur) n'accepte plus que les jetons de **revendeur** (un jeton de scan y est refusé, et inversement) ;
  - routes (`routes/api/scan.js`, `controllers/scanController.js`) : `GET /bons/:code` (détail : origine, client, téléphone, dû, retiré, reste, statut, bon de revendeur signalé, dernier retrait, historique ; usine + gestionnaire), `POST /bons/enlever` et `/bons/retourner` (usine seule ; dépassement refusé en ligne), `GET /bons-ouverts` (copie hors ligne ; usine), `POST /sync` (envoi groupé hors ligne : uuid obligatoire, conflit = **anomalie** jamais refusée, doublon reconnu, erreurs par opération ; usine), `GET /mes-operations` (usine + gestionnaire) ;
  - **heure de l'opération** : plus de 5 min dans le futur → refusée ; plus de 7 jours → refusée ; arrivée plus de 24 h après le scan → acceptée en anomalie ;
  - déploiement : vérifier `JWT_SECRET` dans le `.env` de production (ajouté à la procédure globale) ;
  - tests : `tests/serveur/scan-api.test.js`.
- **Étape 2, fonctionnalité 2 — FAITE le 2026-11-26 (non commitée ; tests `scan-revendeur` : 20 / 20)** : routes API des revendeurs pour l'application de scan, **en ligne obligatoire** (pas d'envoi groupé hors ligne pour les revendeurs).
  - `controllers/scanRevendeurController.js`, routes dans `routes/api/scan.js` :
    - `GET /api/scan/revendeurs` (usine + gestionnaire en consultation) : `a_charger` (demandes validées du jour avec numéro du bon), `charges` (chargé, bonus, vendu, reste à vendre), `retours_a_faire` (journées clôturées, **y compris d'hier**) ;
    - `POST /api/scan/revendeurs/charger` `{ code }` (usine seule) : chargement en totalité, le stock sort ; second envoi, demande non validée ou annulée, bon d'une vente → refusés ;
    - `GET /api/scan/revendeurs/retour/:journee` (usine seule) : chargé, bonus, vendu, doit ramener, encaissé, remise — **aucun champ prérempli** ; journée non clôturée ou retour déjà fait → refusé ;
    - `POST /api/scan/revendeurs/retour/:journee` `{ ramene, bonus_ramene, bonus: 'correct'|'manque', manque_bonus, commentaire }` (usine seule) : mêmes règles que le web (dette, manque de bonus, anomalie si surplus, stock remis, bon clôturé) ;
  - pas de demande de secours dans l'application de scan (reste sur le web, gestionnaire / admin) ;
  - tests : `tests/serveur/scan-revendeur.test.js`.
- **Étape 2, fonctionnalité 3 — FAITE le 2026-11-26 (non commitée ; tests `scan-stock` 21 / 21, `stock` + `verifier-base` 17 / 17)** : routes API production, pertes, inventaire et stock du moment pour l'application de scan.
  - **SQL** (section « Étape 2, fonctionnalité 3 » de `commandes.txt`, exécutée sur bamti_test, **à exécuter sur bamti_gestion**) : `stock_sachet_entrees` + `uuid` (unique, anti-doublon) + `id_user` (qui a saisi ; la saisie web le remplit aussi) ;
  - `controllers/scanStockController.js`, routes dans `routes/api/scan.js` :
    - `GET /api/scan/stock` (usine, gestionnaire) : physique, engagé (réservé par les bons), disponible ;
    - `POST /api/scan/production` `{ uuid, quantite, date_production, observation, date_operation }` (droit `stock_sachet.produire`) : **date = jour de la saisie ou la veille** (plus ancienne → web) ; même uuid renvoyé → `deja_recu`, compté une fois ; `GET /api/scan/production` : productions du jour + total ;
    - `POST /api/scan/pertes` `{ uuid, quantite, motif, date_operation }` (droit `stock.perte`) : source `mobile`, doublon reconnu, **reçue plus de 24 h après → anomalie**, plus de 7 jours → refusée ; `GET /api/scan/pertes` : pertes du jour (annulées signalées, hors total) ; l'annulation reste sur le web (admin) ;
    - inventaire **en ligne obligatoire**, en deux temps : `POST /inventaire/verifier` `{ stock_compte }` → stock calculé, écart, uuid (rien enregistré) ; `POST /inventaire/valider` `{ uuid, stock_compte, stock_calcule, observation }` → **409 si le stock a bougé** (recompter), écart → ajustement, double envoi reconnu (mémoire courte des uuid, comme la session du web) ;
  - tests : `tests/serveur/scan-stock.test.js`.
- **Étape 2, fonctionnalité 4 — FAITE le 2026-11-26 (non commitée ; application : 20 tests ; serveur : `scan-mot-de-passe` 5 / 5)** : application **« BAMTI Usine »** (dossier `usine/`, Ionic 9 + Vue, onglets en bas).
  - serveur : `POST /api/scan/auth/change-password` (`scanController.changerMotDePasse` ; 400 si l'actuel est faux, pour ne pas déconnecter) ;
  - application : `src/services/` `http.ts` (messages en français, délai 15 s, 401 → session fermée), `session.ts` (jeton 7 jours gardé, reprise au démarrage, pas de connexion hors ligne), `auth.ts` (connexion, mot de passe, déconnexion), `onglets.ts` (onglets selon les droits), `code.ts` (numéro du bon, mêmes règles que le serveur), `lecteurQR.ts` (ML Kit modèle intégré, `startScan` caméra derrière l'application, classe `lecteur-actif`, vibration, lampe), `stock.ts` ;
  - écrans : `ConnexionPage`, `TabsPage`, `AccueilPage` (stock du moment), `ScannerPage` (caméra + saisie ; affiche le numéro lu, le détail viendra en F5), `RevendeursPage` et `StockPage` (« bientôt »), `MoiPage` (mot de passe, déconnexion) ;
  - Android : `npx cap add android` fait ; permission CAMERA ; `androidScheme: 'http'` + cleartext (essais locaux) ; `usine/.env.local` (serveur local, ignoré par git, à supprimer avant l'APK de production — ajouté à la procédure globale de `commandes.txt`) ;
  - tests : `usine/tests/unit/{code,onglets,session}.spec.ts`, `server/tests/serveur/scan-mot-de-passe.test.js`.
  - **design (demande de l'utilisateur, 2026-11-26 : « très beau design, professionnel »)** : icône et écran de démarrage = images de l'application revendeur (`usine/assets/icon.png`, `splash.png`, générés avec `npx capacitor-assets generate --android`) ; logo `usine/public/img/logo.png` (découpé de l'icône, fond blanc, posé dans une pastille ronde) ; thème clair aux couleurs du logo (`src/theme/variables.css` : bleu `#0a7fc9`, indigo `#2e3192`, ciel `#4fc3f7`, dégradés, cartes arrondies, ombres douces, barre d'onglets) ; composants `EnTete.vue` (en-tête dégradé + mini-logo) et `BientotCarte.vue` ; classes communes `.bandeau`, `.carte`, `.carte-titre`, `.pastille`, `.message`, `.champ`, `.bouton-principal`, `.bouton-secondaire` — **à réutiliser pour les écrans des fonctionnalités 5 à 7**.
- **Étape 2, fonctionnalité 5 — FAITE le 2026-11-26 (non commitée ; application : 40 tests ; serveur : `scan-api` 25 / 25)** : écrans scanner → détail du bon → retrait / retour, et « Mes opérations ».
  - **décisions (2026-11-26)** : 1. **confirmation** avant retrait et retour (« Remettre 40 sachets à Moussa Ali ? ») ; 2. **alerte de double remise** (bandeau orange) si le dernier retrait du bon a moins de **30 min** — simple alerte, retrait possible ; 3. **motif du retour obligatoire** (choix : « Erreur au retrait », « Le client a rendu des sachets », « Autre » + précision ; les sachets abîmés = perte) ; 4. « Mes opérations » = tous les mouvements de stock du jour de la personne (retraits, retours, pertes, chargements ; la production s'y ajoute depuis la F7) ;
  - serveur : `scanController.motifRetour` — motif obligatoire pour `/bons/retourner` et pour les retours de `/sync` ;
  - application : `services/bons.ts` (lecture, retrait, retour, mes opérations, `nouvelUuid` : un uuid par formulaire ouvert → un double appui ne retire pas deux fois), `services/regles.ts` (double remise, blocages, retour possible, quantité, motif, libellés), `components/CompteurQuantite.vue` (− / champ / +, borné), `views/BonPage.vue` (route `/onglets/scanner/bon/:code` : statut, client + téléphone cliquable, dû / retiré / reste + jauge, alerte, blocage soldé / annulé / clôturé / revendeur, « Consultation seule » pour le gestionnaire, formulaires, écran de réussite avec vibration et « Scanner le bon suivant » qui rouvre la caméra, historique), `ScannerPage` (le numéro ouvre l'écran du bon), `AccueilPage` (liste « Mes opérations » : Envoyé / Anomalie) ; `EnTete` accepte un bouton retour ;
  - **en ligne seulement** dans cette fonctionnalité (sans réseau : message, rien d'enregistré) ; le hors ligne viendra en F8 ;
  - tests : `usine/tests/unit/{regles,bons}.spec.ts`, `server/tests/serveur/scan-api.test.js` (retour sans motif refusé).
- **Étape 2, fonctionnalité 6 — FAITE le 2026-11-26 (non commitée ; application : 16 tests `revendeurs.spec.ts` ; aucun changement serveur, aucun SQL)** : onglet **Revendeurs** de « BAMTI Usine » (routes de la F2).
  - **décisions (2026-11-26)** : 1. un **bon de revendeur scanné n'importe où** (onglet Scanner) mène directement à l'écran de chargement de ce revendeur, avec confirmation ; s'il n'est pas « à charger » aujourd'hui, la raison s'affiche (déjà chargé, journée clôturée, annulé, demande pas encore validée) ; le gestionnaire (consultation) garde l'écran du bon ; 2. **compteur** (pastille rouge) sur l'onglet Revendeurs = à charger + retours à faire, **usine seulement** ; mis à jour à l'ouverture de l'application, au retour au premier plan, à l'accueil et à l'ouverture de l'onglet (pas d'interrogation permanente) ;
  - **en ligne obligatoire** (ces opérations créent la dette et ferment la journée) ;
  - application : `services/revendeurs.ts` (liste du jour, chargement, préparation / enregistrement du retour, `compteurRevendeurs`, `nombreAFaire`, `actualiserCompteur`), `services/regles.ts` (`calculRetour` = mêmes règles que `services/journeeRevendeur.enregistrerRetour`, `retardRetour`, `raisonPasACharger`, `entierOuNul`), vues `RevendeursPage` (à charger / retours à faire avec « En retard (hier) » et clôture de secours / en tournée avec jauge vendu ; bouton « Scanner le bon d'un revendeur » ; « Consultation seule » pour le gestionnaire), `ChargerRevendeurPage` (route `/onglets/revendeurs/charger/:code` : quantité + bonus = total, confirmation, réussite + vibration, « Scanner le bon suivant »), `RetourRevendeurPage` (route `/onglets/revendeurs/retour/:journee` : chargé / bonus / vendu / doit ramener, encaissé et remise pour information, saisie à l'aveugle, « Bonus correct » / « Il manque N », commentaire, calcul en direct vert / rouge / orange, confirmation, résultat dette / anomalie) ; `BonPage` redirige un bon de revendeur ; `TabsPage` (pastille, `App` resume) ; routeur : `meta.droit` (écran d'action sans le droit → liste de l'onglet).
- **Étape 2, fonctionnalité 7 — FAITE le 2026-11-26 (non commitée ; application : `stock.spec.ts` 13 tests ; serveur : `scan-api` 26 / 26, `scan-stock` 21 / 21 ; aucun SQL)** : onglet **Stock** de « BAMTI Usine » (routes de la F3).
  - **décisions (2026-11-26)** : 1. **inventaire à l'aveugle** : le chiffre du logiciel n'est montré qu'après « Vérifier » ; 2. perte « **Autre** » : **précision obligatoire** (« Autre : … ») ; 3. la **production** apparaît dans « **Mes opérations** » (serveur : `scanController.mesOperations` lit aussi `stock_sachet_entrees` de la personne, type `production`) ; 4. **gestionnaire** : les trois écrans, avec le bandeau « Vous saisissez en secours (normalement fait par l'usine) » ;
  - **en ligne** pour l'instant (hors ligne en F8) ; un uuid par saisie, gardé si l'envoi échoue (réessayer ne compte pas deux fois), renouvelé après réussite ; « déjà reçue » signalé ;
  - application : `services/stock.ts` (production, pertes, inventaire vérifier / valider ; 409 = le stock a bougé → recompter), `services/regles.ts` (`MOTIFS_PERTE` = liste du web, `motifPerte`, `erreurNombre`, `erreurComptage`, `dateProduction` aujourd'hui / hier, `ecartTexte`, libellé « Production »), `services/confirmer.ts`, `components/EcranReussite.vue`, `CompteurQuantite` (max facultatif, min réglable) ; vues `StockPage` (stock du moment + tuiles avec les chiffres du jour, selon les droits), `ProductionPage` (`/onglets/stock/production` : quantité, « Aujourd'hui » / « Hier (travail de nuit) », observation, confirmation, réussite, production du jour avec total), `PertesPage` (`/onglets/stock/pertes` : quantité, motif, confirmation, pertes du jour : annulées barrées et hors total, anomalies), `InventairePage` (`/onglets/stock/inventaire` : 1. comptage + observation → « Vérifier » ; 2. compté / logiciel / écart coloré → « Valider » (confirmation si écart) ou « Recompter » ; refus 409 → retour au comptage) ; routeur : `meta.droit` sur les trois écrans ; `AccueilPage` : icône de la production.
- **Étape 2, fonctionnalité 8 — FAITE le 2026-11-26 (non commitée ; application : `hors-ligne.spec.ts` 14, `horloge.spec.ts` 9 ; serveur : `scan-api` 28 / 28 et les autres tests `scan-*` OK ; aucun SQL)** : mode hors ligne de « BAMTI Usine » + contrôle de l'horloge.
  - **décisions (2026-11-26)** : 1. bon **inconnu sur le téléphone** hors ligne : retrait refusé, message clair ; copie des bons mise à jour à l'ouverture, après chaque envoi, toutes les 5 min ; 2. opération **refusée définitivement** par le serveur : gardée en rouge « Refusée : motif », plus renvoyée, retirée par la personne après confirmation ; 3. **déconnexion toujours possible** (ex. pause : personne ne doit travailler au nom d'un autre) ; les opérations en attente partent **au nom de leur auteur** au retour du réseau, même si quelqu'un d'autre est connecté (la tablette garde son jeton **uniquement pour cet envoi**) ; jeton expiré (7 jours) : elles attendent sa reconnexion, la tablette affiche « N opérations de X attendent sa connexion » ; 4. stock du moment hors ligne : dernier chiffre connu « au HH:MM » ; 5. bascule hors ligne après **5 s** sans réponse (opérations possibles hors ligne), 15 s pour le reste ; 6. **date / heure / fuseau de la tablette** (demande de l'utilisateur) : contrôlés **à la connexion** (refusée si plus de **5 min** d'écart ou fuseau différent du Niger) et **à chaque réponse du serveur** pendant la session (écran bloquant « Réglez la date et l'heure » jusqu'à correction) ; sans réseau, le serveur garde ses protections (futur, plus de 7 jours) ;
  - hors ligne : retrait / retour de bons clients, production, pertes ; en ligne obligatoire : revendeurs, inventaire, connexion, mot de passe ;
  - serveur : `middleware/heureServeur.js` (`heure_serveur` + `fuseau_minutes` du fuseau `RAPPORT_TIMEZONE`, Africa/Niamey par défaut, dans **chaque réponse JSON** de `/api/scan`, erreurs comprises), branché dans `routes/api/scan.js` ;
  - application : `services/horloge.ts` (`controleHorloge`, `noterHeureServeur`, `horloge` réactif), `services/file.ts` (file `bamti_usine_file` : uuid, auteur, heure, statut attente / refusée ; jetons gardés `bamti_usine_jetons` ; `envoyerFile` : `/sync` groupé pour retraits / retours, puis production et pertes une par une ; un seul envoi à la fois ; 401 d'un tiers sans fermer la session courante ; `attendentConnexion`), `services/bonsLocaux.ts` (copie `bamti_usine_bons` de `/bons-ouverts`, `bonLocal` = copie + opérations en attente, `appliquer`, `statutDe`), `services/envoiAuto.ts` (après saisie, retour du réseau, premier plan, toutes les 5 min, ouverture — démarré dans `main.ts`, même sans personne connectée), `bons.ts` (`lireBonOuLocal`, `retirerOuGarder`, `ramenerOuGarder`), `stock.ts` (`produireOuGarder`, `perdreOuGarder`, `lireStockOuGarde`), `http.ts` (`delai`, `jetonTiers`, `estHorsLigne`, `sansReseau`, crochet heure du serveur), `auth.ts` (connexion refusée si horloge fausse ; jeton mémorisé ; déconnexion → jeton oublié s'il n'y a plus rien à envoyer) ; composants `BandeauAttente.vue` (sous l'en-tête de tous les écrans : « N opérations sur le téléphone · Envoyer », « dont N d'Issa : attend sa connexion ») ; `App.vue` (écran bloquant de l'horloge) ; `BonPage` (bandeau « Hors ligne : données du téléphone (copie de HH:MM) », historique masqué, réussite « Enregistré sur le téléphone ») ; `ProductionPage`, `PertesPage` ; `AccueilPage` (« Mes opérations » : Sur le téléphone / Refusée + « Retirer de la liste » / Envoyé / Anomalie ; stock gardé) ; `StockPage` (stock gardé) ; `MoiPage` (déconnexion avec avertissement des opérations restantes).
- **Étape 2, fonctionnalité 9 — FAITE le 2026-11-26 (non commitée ; serveur : `scan-anomalies` 6 / 6, `suivi-revendeur` et `verifier-base` OK ; SQL : section « Étape 2, fonctionnalité 9 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : anomalies de l'application dans la page web « À vérifier ».
  - **décisions (2026-11-26)** : 1. **une seule page « À vérifier »** (et une seule pastille) pour tout ; lien aussi dans le menu **Stock → Sachets** (visible après la bascule, `bonsActifs`) ; 2. non vérifiée **après 48 h** (depuis l'arrivée au serveur) : badge rouge « **En retard** », les plus anciennes en premier ; 3. rien ne change dans l'application (badge « Anomalie » seulement) ; 4. **admin seul** (le gestionnaire fait des saisies de secours : il ne vérifie pas son propre travail) ;
  - anomalies listées : `mouvements_stock` avec `anomalie = 1` et `source = 'mobile'` (conflit sur un bon hors ligne : soldé, annulé, clôturé, dépassement ; reçue plus de 24 h après le scan) ; les retours du soir des revendeurs gardent leur propre partie ;
  - chaque ligne : opération et quantité, auteur, heure du scan et d'arrivée, bon (numéro, origine, client, dû / retiré / statut), **autres retraits du même bon** (doublon), raison ; « Marquer vérifiée » avec **commentaire obligatoire** — **ne corrige rien** (le stock est déjà juste ; correction par l'inventaire ou un retour) ; historique des 20 dernières ;
  - serveur : `models/mouvement_stock.js` (`anomalie_verifiee_par`, `anomalie_verifiee_le`, `anomalie_commentaire`), `suiviRevendeurController` (`aVerifier` + `verifierOperation`), route `POST /revendeurs/verifier/operation/:id`, `utils/menu.js` (pastille `aVerifier` + anomalies de l'application), `config/menu.js` (lien Stock), vue `revendeurs/verifier.ejs` (titre « À vérifier », partie « Opérations de l'application à vérifier »).
- **Étape 2, fonctionnalité 10 — FAITE le 2026-11-26 (non commitée ; application : `apk.spec.ts` 5 ; serveur : `verifier-base` 5 / 5 ; aucun SQL)** : « BAMTI Usine » dans le déploiement global. **Étape 2 terminée.**
  - **décisions (2026-11-26)** : 1. **vraie clé de signature** pour « BAMTI Usine » (`usine/android/bamti-usine.jks` + `keystore.properties`, jamais dans Git, deux copies sûres) ; l'application revendeur (signée aujourd'hui avec la clé de test du PC) recevra sa propre clé au déploiement global (procédure écrite, rien changé maintenant) ; 2. **`npm run apk`** (`usine/scripts/apk.mjs`) : refuse si `.env.local` existe, si l'adresse n'est pas en https ou si la clé manque ; affiche le serveur, augmente le numéro de version (versionCode N+1, versionName 1.0.N+1), fabrique et signe ; 3. `verifierBase` affiche **l'heure du serveur** (fuseau de Niamey) et avertit si MySQL et Node diffèrent (heure ou fuseau) ; 4. serveur de production en **https** (réponse de l'utilisateur) : l'APK de production **refuse le http** (`capacitor.config.ts` : `cleartext` seulement hors production, `BAMTI_PRODUCTION=1` posé par `npm run apk` ; `androidScheme` inchangé pour ne pas perdre les données de la tablette) ; 5. **fiche d'une page** à imprimer : `usine/fiche-usine.html` (A4, vérifiée en PDF : 1 page) ;
  - `commandes.txt`, « DÉPLOIEMENT GLOBAL » complété : heure du serveur (point 0), formation de l'usine (point 1, magasinier → usine), comptes « usine » (point 3), `RAPPORT_TIMEZONE` et NTP (point 4), signature + `npm run apk` + réglage automatique de l'heure des tablettes + signature de l'application revendeur (point 5), contrôles du premier jour de « BAMTI Usine » (point 7) ;
  - fichiers : `usine/android/app/build.gradle` (bloc `signingConfigs.release` lu dans `keystore.properties`), `usine/.gitignore` et `usine/android/.gitignore` (clé), `usine/package.json` (`apk`), `usine/scripts/apk.mjs` + `apk.d.mts`, `server/scripts/verifierBase.js` (`heureDuServeur`, `horlogeMysql`).
- **Application revendeur — même outil d'APK que l'usine (2026-11-26, demande de l'utilisateur ; non commité)** : `revendeur/scripts/apk.mjs` (`npm run apk` : refuse si `.env.local`, si l'adresse n'est pas en https ou si la clé manque ; version augmentée ; APK signée), vraie clé (`revendeur/android/bamti-revendeur.jks` + `keystore.properties`, jamais dans Git ; la clé « de test » du PC n'est plus utilisée), `capacitor.config.ts` (http refusé dans l'APK de production), `.gitignore` (racine + `revendeur/android`) ; test `revendeur/tests/unit/apk.spec.ts` (5) ; `commandes.txt` point 5 : création de la clé, `npm run apk`, **première installation = désinstaller l'ancienne application** (autre clé) après que le revendeur a tout envoyé. Correctif dans `usine/scripts/apk.mjs` : les adresses en commentaire de `http.ts` sont ignorées.
- **Étape 3 — découpage (2026-11-27)** : 1. tournées côté serveur ; 2. commandes → bons (la validation ne sort plus le stock) ; 3. feuille « Commandes du jour » avec QR de tournée ; 4. feuilles des réservations (du jour, non livrées) avec QR de tournée (+ petit QR par ligne si utile) ; 5. routes de l'application pour les tournées ; 6. écrans « Tournée » départ / retour dans « BAMTI Usine » ; 7. suivi des tournées sur le web (en retard = partie sans retour) ; 8. tickets (bon + QR, « Effectuer vente » ne retire plus le stock) ; 9. mise en déploiement.
- **Étape 3, fonctionnalité 1 — FAITE le 2026-11-27 (non commitée ; serveur : `tournees` 15 / 15, `stock` et `verifier-base` OK ; SQL : section « Étape 3, fonctionnalité 1 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : tournées côté serveur (pas d'écran).
  - **décisions (2026-11-27)** : 1. numéro de la tournée (QR de la feuille) = **10 chiffres comme les bons**, unique parmi bons ET tournées (`stockEau.genererCode` vérifie les deux tables) : un seul scanner, l'application reconnaît « bon » ou « tournée » ; 2. départ : **tout le prévu par défaut**, une ligne peut être **baissée ou mise à 0**, jamais au-delà du reste du bon ; 3. un bon sur **une seule tournée non rentrée** à la fois ; 4. **retour obligatoire** : une tournée partie le reste jusqu'au retour (en retard dans le suivi, F7), ses bons restent bloqués ; 5. **livreur saisi à l'impression** (imprimé sur la feuille), modifiable jusqu'au départ ;
  - tables `tournees` (code, type commande / réservation, date, livreur, statut préparée / partie / rentrée / annulée, qui et quand pour création, départ, retour, annulation, `uuid_depart`, `uuid_retour`, commentaire) et `tournee_lignes` (bon, prévu = reste à l'impression, chargé, ramené ; livré = chargé − ramené) ; `mouvements_stock.id_tournee` (existait) relie retraits et retours à leur tournée ;
  - `services/tournees.js` : `bonsDisponibles(type)`, `creerTournee`, `trouverTournee(code)`, `modifierLivreur`, `annulerTournee` (préparée seulement, motif obligatoire), `depart` (quantités par ligne, verrous, uuid anti-doublon), `retour` (chaque ligne chargée obligatoire, ramené ≤ chargé, uuid), `totaux` ; `stockEau.enlever` / `retourner` acceptent `id_tournee` ; modèles `tournee.js`, `tournee_ligne.js`.
- **Étape 3, fonctionnalité 2 — FAITE le 2026-11-27 (non commitée ; serveur : `commandes-bons` 9 / 9 ; `tournees`, `stock`, `pages`, `retour-revendeur` OK ; aucun SQL)** : les commandes passent aux bons (après la bascule ; avant, rien ne change).
  - **décisions (2026-11-27)** : 1. bon créé **à la création** de la commande ; 2. **modification** seulement tant que rien n'est parti (aucun sachet retiré, pas sur une feuille non rentrée), le bon suit (quantité, client) ; la **suppression devient une annulation** (commande « annulée » + bon annulé, la trace reste), même condition ; 3. **validation = commande terminée** : vente du **livré** (retiré du bon, retours de tournée déduits), **reste abandonné** (bon clôturé) ; refusée si une tournée n'est pas rentrée ou si rien n'est livré (pour livrer le reste demain : ne pas valider) ; la validation ne touche plus au stock ; 4. **livreur repris des tournées** (« Issa / Moussa » si plusieurs ; « Retrait à l'usine » sans tournée) ; 5. **script de la bascule** `node scripts/bonsCommandesEnAttente.js` (bons des commandes en attente créées avant ; relancer ne crée rien ; ajouté au point 4 de la procédure) ;
  - `services/commandesBons.js` (`creerBonCommande`, `livraison`, `livraisonsDesCommandes`, `verifierModifiable`, `verifierValidable`, `creerBonsManquants`) ; `commandeController` (création avec bon, modification / annulation, validation du livré + `cloturerBon`, sans bon = ancien fonctionnement) ; vue `commandes/index.ejs` (bon et livré sous la quantité, « Sur la feuille n° … » ou « Rien n'a encore été livré » à la place de « Valider », « Annuler » au lieu de « Supprimer », fenêtre de validation : livré, reste abandonné, livreur des tournées, champ livreur masqué) ; `stockEau` : message d'un bon clôturé selon l'origine (« commande terminée » / « journée du revendeur terminée »).
- **Étape 3, fonctionnalité 3 — FAITE le 2026-11-27 (non commitée ; serveur : `tournees-commandes` 7 / 7 ; `commandes-bons`, `tournees`, `pages`, `verifier-base` OK ; SQL : section « Étape 3, fonctionnalité 3 » de `commandes.txt` (tournees.immatriculation), passée sur bamti_test, À PASSER sur bamti_gestion)** : feuille « Commandes du jour » avec QR de tournée (après la bascule ; avant, la page imprime le tableau comme avant).
  - **décisions (2026-11-27)** : 1. **un seul bouton « Imprimer la feuille de tournée »** : lignes cochées dans les deux tableaux (du jour + en retard) ; 2. **immatriculation gardée** (colonne `tournees.immatriculation`), chauffeur et immatriculation obligatoires ; 3. colonnes à remplir à la main **« Livré »** et **« Signature du client »** ; 4. partie **« Feuilles de tournée d'aujourd'hui »** (et celles d'avant pas encore rentrées) : **Réimprimer** (même feuille, même QR), **Annuler** (pas encore partie, motif obligatoire) ; 5. imprimer : droit `commandes` ; annuler : `commandes.gerer` (admin, gestionnaire) ;
  - imprimer = **créer la tournée** puis afficher la feuille (impression lancée à l'ouverture) ; une commande sans bon, déjà sur une feuille non rentrée, annulée ou sans reste n'est **pas cochable** (raison affichée) ; une commande livrée en partie part avec son **reste** ;
  - `controllers/tourneeController.js` (`creer`, `feuille`, `annuler`, `feuillesDuJour` ; prévu pour les réservations en F4), routes `POST /commandes/tournee`, `GET /commandes/tournee/:id/feuille`, `POST /commandes/tournee/:id/annuler` ; vue `tournees/feuille.ejs` (A4 : QR avec marge blanche, n° en clair, date, statut, chauffeur, véhicule, lignes client / téléphone / n° de commande / à livrer / PU / montant / Livré / Signature, total, consigne, signatures chargement et retour) ; `commandes/jour.ejs` (bouton, cases cochables, raisons, feuilles du jour) ; `services/tournees.creerTournee` accepte `immatriculation`.
- **Étape 3, fonctionnalité 4 — FAITE le 2026-11-27 (non commitée ; serveur : `tournees-reservations` 6 / 6 ; `tournees-commandes`, `tournees`, `reservations`, `commandes-bons`, `pages` OK ; aucun SQL)** : feuilles des réservations avec QR de tournée (après la bascule ; avant, pages comme avant).
  - **décisions (2026-11-27)** : 1. bouton « Imprimer la feuille de tournée » sur **« Réservations du jour »** (du jour + en retard) **et « Non livrées »** ; « Feuilles de tournée d'aujourd'hui » sur « Réservations du jour » ; 2. feuille avec l'**adresse** et la mention **« Payé »** (pas de montant : la réservation est déjà payée) ; 3. **pas de petit QR par ligne** (le bon d'une réservation s'imprime déjà seul, bouton 🖨) ; 4. au **retour** de la tournée, une réservation **livrée en entier** passe **« livrée » automatiquement** avec le livreur de la feuille (livrée en partie : reste non livrée, repart avec son reste ; « Livrer » manuel gardé pour un retrait à l'usine) ; 5. script de la bascule `node scripts/bonsReservationsNonLivrees.js` (non livrées sans bon, vente existante ; remplace le traitement manuel du RAPPEL) ; 6. imprimer / réimprimer : droit `reservations` ; annuler une feuille : nouveau droit `tournees.annuler` (admin, gestionnaire) ;
  - `tourneeController` généralisé (CONFIG commande / réservation, page de retour sûre, message au format des réservations) ; routes `POST /reservations/tournee`, `GET /reservations/tournee/:id/feuille`, `POST /reservations/tournee/:id/annuler` ; `services/tournees.retour` marque les réservations livrées en entier ; `tourneesActivesDesBons` exporté ; `reservationController` (`etatsTournee`, `varsTournee`) ; partials `tournee_selection.ejs` (barre, fenêtre chauffeur / véhicule, cases « case-tournee »), `tournee_feuilles.ejs`, `tournee_case.ejs` (colonne « col-case », ignorée par le bouton 🖨 d'une ligne) ; vues `reservations/jour.ejs`, `non-livrees.ejs`, `tournees/feuille.ejs` (adresse, « Payé », « Déjà payé »).
- **Étape 3, fonctionnalité 5 — FAITE le 2026-11-27 (non commitée ; serveur : `scan-tournees` 9 / 9, `scan-api` OK ; aucun SQL)** : routes de l'application pour les tournées.
  - **décisions (2026-11-27)** : 1. **en ligne obligatoire** (départ et retour : pas d'envoi groupé hors ligne) ; 2. départ / retour : **usine seule** (`stock.scanner`) ; lecture et liste : `scan.consulter` (gestionnaire en consultation) ; 3. **« Mes opérations » regroupées** : une ligne par départ (`depart_tournee`) et par retour (`retour_tournee`) de tournée, avec le numéro et le nombre de clients ; 4. **route unique** `GET /api/scan/lire/:code` → « bon » ou « tournée » (la route des bons et la copie hors ligne inchangées) ;
  - routes : `GET /api/scan/lire/:code`, `GET /api/scan/tournees` (à charger, à rentrer, en retard si partie un jour d'avant), `GET /api/scan/tournees/:code` (en-tête, départ / retour : qui et quand, lignes : client, téléphone, adresse, référence, bon, prévu, **reste actuel**, chargé, ramené, livré ; totaux), `POST /api/scan/tournees/:code/depart` (uuid obligatoire, `quantites` par ligne), `POST /api/scan/tournees/:code/retour` (uuid, `ramenes` par ligne, commentaire) ; erreurs 400, introuvable 404 ;
  - `controllers/scanTourneeController.js` ; `scanController.mesOperations` regroupe les mouvements qui ont un `id_tournee`.
- **Étape 3, fonctionnalité 6 — FAITE le 2026-11-27 (non commitée ; application : `tournees.spec.ts` 11 ; `revendeurs`, `onglets`, `regles` OK ; aucun changement serveur)** : écrans « Tournée » dans « BAMTI Usine ».
  - **décisions (2026-11-27)** : 1. onglet **« Revendeurs » renommé « Livraisons »** (nom technique inchangé) avec deux parties **Revendeurs | Tournées** ; la pastille compte aussi les feuilles à charger et à rentrer (usine) ; 2. au retour, on tape **ce qui revient** (compté à l'usine), le **livré se calcule** (à comparer avec la colonne « Livré » de la feuille) ; 3. champs **vides** au départ + bouton **« Tout a été livré (0 partout) »** ; enregistrement refusé tant qu'une ligne chargée est vide ; 4. client passé à l'usine entre l'impression et le départ : ligne réglée sur le **reste**, mention orange « Déjà retiré en partie à l'usine : reste N » ;
  - **Scanner** : `lireCode` (5 s) → feuille = écran de la tournée, bon = écran du bon ; sans réseau ou numéro inconnu : écran du bon (copie du téléphone) ;
  - **écran de la tournée** (`/onglets/revendeurs/tournee/:code`) : en-tête (statut, numéro, type, date, chauffeur, véhicule), chiffres ; **départ** (compteur par ligne de 0 au reste, total en direct, confirmation « Charger N sachets pour X (véhicule) ? ») ; **retour** (champ « Revenu », livré par ligne en direct, commentaire, confirmation « N livrés, M remis en stock ») ; réussite avec vibration ; rentrée / annulée / gestionnaire : lecture seule ;
  - `services/tournees.ts` (`lireCode`, `lireTournee`, `depart`, `retour`, `listeTournees`, `compteurTournees`, `actualiserCompteurTournees`), `services/regles.ts` (`chargeParDefaut`, `retireEnPartie`, `erreurChargement`, `calculRetourTournee`, libellés « Départ tournée » / « Retour tournée »), `components/ListeTournees.vue` (à charger / à rentrer, « En retard »), `views/TourneePage.vue`, `RevendeursPage` (segment, `?partie=tournees`), `TabsPage` (pastille revendeurs + tournées), `ScannerPage`, `AccueilPage` (lignes de tournée dans « Mes opérations »).
- **Étape 3, fonctionnalité 7 — FAITE le 2026-11-27 (non commitée ; serveur : `tournees-suivi` 7 / 7 ; `scan-tournees`, `tournees-commandes`, `pages` OK ; aucun SQL)** : suivi des tournées sur le web.
  - **décisions (2026-11-27)** : 1. lien **« Tournées »** dans Stocks → Sachets (après la bascule), droit `tournees.suivi` (admin, gestionnaire, usine) ; 2. **pastille** `tourneesEnRetard` = parties un jour d'avant et pas rentrées ; 3. **départ et retour en secours** sur la page de détail (tablette en panne), droit `tournees.secours` (usine, gestionnaire), mêmes règles que l'application, source « web », auteur gardé ; 4. « **N commande(s) livrée(s) à valider** » sur le détail, avec lien vers la page des commandes (la validation reste au même endroit) ;
  - **liste** `/tournees/index` : filtres période (7 jours par défaut) / type / statut ; une ligne par feuille (n°, type, date, chauffeur, véhicule, clients, prévu, chargé, livré, revenu, statut, « En retard » en rouge, **toujours visible même hors période**) ; totaux ;
  - **détail** `/tournees/:id` : créée par / départ / retour (qui et quand), commentaire, annulation (qui, motif), totaux, lignes (client, adresse, référence, bon, prévu, chargé, revenu, livré) avec l'**état** de la commande (« Validée », « À valider », « Reste N à livrer », « Annulée ») ou de la réservation (« Livrée », « Reste N à livrer ») ; **Réimprimer** (`/tournees/:id/feuille`, quel que soit le type) ; formulaires de secours (« Tout a été livré », livré calculé en direct) ;
  - **attention** : les champs des formulaires de secours s'appellent `quantites[l12]` / `ramenes[l12]` (le « l » empêche le lecteur de formulaire `qs` d'en faire une liste et de perdre les numéros de ligne) ;
  - `controllers/suiviTourneeController.js`, `routes/tournees.js` (monté dans `app.js`), vues `tournees/index.ejs`, `tournees/detail.ejs` ; `config/permissions.js`, `config/menu.js`, `utils/menu.js` ; `scanTourneeController.detailTournee` donne aussi `origine_id`.
- **Étape 3, fonctionnalité 8 — FAITE le 2026-11-27 (non commitée ; serveur : `tickets-bons` 7 / 7 ; `stock`, `scan-api`, `retrait`, `tournees`, `pages` OK ; SQL : section « Étape 3, fonctionnalité 8 » de `commandes.txt` (tickets.date_remise_bon, id_user_remise), passée sur bamti_test, À PASSER sur bamti_gestion)** : tickets et bons (après la bascule ; avant, comme avant).
  - **le ticket (explication de l'utilisateur, 2026-11-27)** : un client appelle le patron et demande N sachets, en disant qui il envoie et avec quelle voiture ; le **patron ouvre le ticket** ; quand la personne arrive, la **caissière vérifie** (nom / voiture) et lui **remet le bon** ; l'**usine** remet les sachets ; le **soir, le patron valide** les tickets livrés (« Effectuer vente » = création de la vente). En principe pas de retour (« Ramener des sachets » de l'application reste possible avant la vente) ;
  - **décisions (2026-11-27)** : 1. **« LIVRE » automatique** quand l'usine a retiré tout le bon (un retour le remet « BON REMIS ») ; 2. **retiré en partie** : vente du **retiré**, **reste abandonné** (bon clôturé), vente refusée si rien n'est retiré ; 3. le bouton « Livré » de la caissière devient **« Remettre le bon »** (vérification de la personne et de la voiture rappelée, statut **« BON REMIS »**, qui et quand gardés, fiche A5 avec QR, réimprimable) — **pas d'impression à la création** ; 4. modification (le bon suit) et **annulation** (« ANNULE » + bon annulé, masqué de la liste) tant que rien n'est retiré ; 5. **personne ou voiture différente : la caissière refuse et appelle le patron**, qui modifie le ticket (choix (a)) ; ticket abandonné : le patron l'annule ; 6. bascule : script `node scripts/bonsTicketsNonLivres.js` (tickets « NON LIVRE ») ; ticket « LIVRE » sans bon : vente **sans sortie de stock** (sachets partis avant l'inventaire initial) ;
  - statuts : NON LIVRE → BON REMIS → LIVRE → VENTE EFFECTUEE ; ANNULE ;
  - `services/ticketsBons.js` (`creerBonTicket` : bénéficiaire « client — personne, voiture » affiché au scan, `verifierModifiable`, `majApresMouvement` appelé par `stockEau.enlever` / `retourner`, `creerBonsManquants`), `ticketController` (création avec bon, modification, annulation, remise du bon, `ficheBon`, vente du retiré sans sortie), route `GET /tickets/:id/bon`, vues `tickets/bon.ejs`, `tickets/index.ejs` (bon et retiré, « Remettre le bon », « Réimprimer le bon », « Annuler », vente du retiré avec le reste abandonné) ; modèle `ticket.js`.
- **Étape 3, fonctionnalité 9 — FAITE le 2026-11-27 (non commitée ; serveur : `bascule` 2 / 2 ; aucun SQL)** : mise en déploiement de l'Étape 3. **Étape 3 terminée.**
  - **décisions (2026-11-27)** : 1. **une seule commande de bascule** `node scripts/bascule.js` : refuse si `bonsActifs` n'est pas `true`, lance les trois (commandes en attente, réservations non livrées, tickets non livrés), affiche le compte rendu, relancer ne crée rien (les trois scripts restent utilisables) ; 2. **fiches** : `usine/fiche-usine.html` complétée (tournées : chargement, retour, feuille perdue ; onglet Livraisons) et nouvelle **`server/fiche-caisse.html`** (feuilles de tournée, tickets : vérifier puis « Remettre le bon », le soir, à ne pas faire) — chacune vérifiée en PDF : 1 page ; pas de fiche livreur (la consigne est sur la feuille) ;
  - `commandes.txt`, « DÉPLOIEMENT GLOBAL » : point 4 = `node scripts/bascule.js` ; point 1 = formation caissière / livreurs / usine / patron-gestionnaire pour l'Étape 3 ; point 7 = contrôles du premier jour (commande, réservation, ticket, aucune tournée en retard le soir) ; SQL de l'Étape 3 aux points k, l, m.
  - **incident (2026-11-27)** : en vérifiant le refus de `bascule.js`, je l'ai lancé sur `bamti_gestion` alors que la copie locale avait `bonsActifs: true` : 4 bons créés (commandes 15, 16, 17 et réservation 7 ; bons n° 19 à 22, aucun mouvement, aucune feuille). Signalé à l'utilisateur, puis **supprimés à sa demande le 2026-11-27** (revérifiés juste avant : aucun mouvement, aucune feuille) ; règle ajoutée à la mémoire : ne plus lancer de script qui écrit dans la base locale sans demander.
- **Étape 4 — décisions de l'utilisateur (2026-11-27), à appliquer (elles précisent le § 5.5)** :
  - **Famille** : seul l'**admin** règle les quantités ; **trois plafonds par membre : jour, semaine, mois** (la semaine remplace l'année) ; les trois s'appliquent en même temps (la caisse autorise au plus le plus petit reste) ; **membre sans aucun plafond : refusé** à la caisse ; plafond atteint : **bloqué** à la caisse ; l'admin peut donner une **exception** (quantité en plus) sur la plateforme pour la **période en cours** ;
  - **Client** : on **garde les deux circuits, séparés** : (1) la **vente normale** avec son reçu et son bon (circuit actuel, sans lien avec la carte) ; (2) le **chargement de la carte** : le client paie (ex. 10 000 F = 200 sachets), la carte est **créditée en sachets** (prix figé), sans bon ni sortie de stock ; **retrait avec la carte** par la caisse : débit de la carte + bon d'enlèvement ;
  - **chaque bon de retrait sur carte imprime un récapitulatif** (ce qu'il a pris, ce qui lui reste) ; **relevé imprimable** à la demande ;
  - **SMS / WhatsApp** au client : étudiés (SMS ≈ 25 FCFA par message chez un fournisseur local, WhatsApp ≈ 0,004 $ mais mise en place plus lourde) ; **pas pour maintenant** (le récapitulatif imprimé suffit) ; **à discuter plus tard avec le chef d'entreprise** (aucun code prévu d'ici là).
- **Étape 4 — découpage (2026-11-27)** : 1. compte des cartes (serveur) ; 2. lecture de la carte à la caisse ; 3. famille : plafonds ; 4. famille : dotation à la caisse ; 5. famille : exception de l'admin ; 6. famille : statistiques ; 7. client : chargement de la carte ; 8. client : retrait avec la carte (récapitulatif imprimé) ; 9. client : relevé et annulations ; 10. mise en déploiement.
- **Étape 4, fonctionnalité 1 — FAITE le 2026-11-27 (non commitée ; serveur : `carte-comptes` 11 / 11 ; `cartes`, `verifier-base`, `pages` OK ; SQL : section « Étape 4, fonctionnalité 1 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : le compte des cartes, côté serveur (pas d'écran).
  - **décisions (2026-11-27)** : 1. le **solde reste sur la carte** (`cartes.solde_sachets`), mis à jour en même temps que chaque ligne du relevé ; `verifierSoldes()` contrôle qu'il égale la somme du relevé ; 2. **périodes à l'heure de Niamey** : jour (minuit à minuit), **semaine du lundi au dimanche**, mois du calendrier ; 3. une **exception** de l'admin compte dans **les trois périodes en cours** (à sa date) ; 4. la famille compte **par membre** (toutes ses cartes, y compris remplacées) ; 5. **rien n'est jamais effacé** : annulation = ligne inverse avec motif ;
  - table `carte_mouvements` (type chargement / retrait / dotation / exception / transfert_sortant / transfert_entrant / annulation, quantité positive, `effet_solde` signé, vente, bon, ligne annulée, motif, qui, quand) ; `membres_famille.plafond_annee` → **`plafond_semaine`** ;
  - `services/carteComptes.js` : `periodes`, `chargerCarte`, `retirerCarte` (solde insuffisant refusé), `transfererSolde`, `disponibleFamille` (par période : plafond, exceptions, pris, reste ; `autorise` = plus petit reste ; `sansPlafond`), `raisonRefus`, `doterFamille` (refus sans plafond, au-delà, membre désactivé), `accorderException` (motif obligatoire, carte active), `annulerMouvement` (pas les annulations ni les transferts ; chargement déjà utilisé refusé ; pas deux fois), `soldeCalcule`, `verifierSoldes` ; `services/cartes.remplacerCarte` transfère le solde par le relevé ; modèle `carte_mouvement.js`.
- **Étape 4, fonctionnalité 2 — FAITE le 2026-11-27 (non commitée ; serveur : `carte-lecture` 7 / 7, `pages` OK ; aucun SQL)** : lire une carte à la caisse.
  - **décisions (2026-11-27)** : 1. lien **« Lire une carte »** dans le menu **Caisse** ; 2. droit **`cartes.lire`** (caissier, gestionnaire, admin ; le réglage des plafonds reste à l'admin) ; 3. **saisie à la main** acceptée (12 chiffres, espaces permis, chiffre de contrôle vérifié) ; 4. **pas de recherche par nom** (sans carte, on ne sert pas ; carte perdue = remplacement) ;
  - page `/caisse-cartes/lire` : champ de scan prêt à l'ouverture (le lecteur envoie « Entrée »), conversion QWERTY → chiffres (`stockEau.normaliserCode`) ; **fiche client** (nom, téléphone, numéro, solde, 5 dernières opérations) ; **fiche famille** (« Peut prendre N » ou « Bloqué » + raison, tableau jour / semaine / mois : plafond, exceptions, déjà pris, reste ; « pas de plafond ») ; erreurs : longueur, chiffre de contrôle, inconnue, **remplacée** (date et motif), désactivée, membre désactivé ;
  - `controllers/carteCaisseController.js`, `routes/carteCaisse.js` (monté sur `/caisse-cartes` dans `app.js`), vue `cartes/lire.ejs` ; `config/permissions.js`, `config/menu.js`.
- **Règle (demande de l'utilisateur, 2026-11-27)** : **l'admin et le gestionnaire font tout ce que fait le caissier avec les cartes** (« Lire une carte » et toutes les actions qui suivront : dotation famille, chargement, retrait), pour prendre un client en charge quand il y a du monde à la caisse. Le droit `cartes.lire` les inclut déjà ; les droits des fonctionnalités 4, 7 et 8 les incluront aussi.
- **Étape 4, fonctionnalité 3 — FAITE le 2026-11-27 (non commitée ; serveur : `famille-plafonds` 7 / 7 ; `cartes`, `carte-lecture`, `verifier-base`, `pages` OK ; SQL : section « Étape 4, fonctionnalité 3 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : plafonds de la famille.
  - **décisions (2026-11-27)** : 1. **admin seul** (page « Membres de la famille », droit `membres`) ; 2. **cohérence** : entiers ≥ 1 ou vide (vide = pas de plafond sur la période), **jour ≤ semaine ≤ mois** pour les périodes remplies, sinon refus avec message ; 3. **dernière modification gardée** (« Modifiés le … par … », colonnes `plafonds_modifies_le`, `plafonds_modifies_par`) ; 4. **pas de réglage en lot** ;
  - effet **immédiat** sur la période en cours (ce qui a déjà été pris reste compté : baisser sous le pris bloque jusqu'à la période suivante) ; tout vider = avertissement (carte refusée) ;
  - liste des membres : colonnes « Plafonds (jour / semaine / mois) » (+ dernière modification) et « Pris / reste » (par période réglée, exceptions, « Peut prendre N », « Bloqué », « Non réglé » en orange) ; action « Plafonds » (fenêtre à trois champs) ; route `POST /membres/plafonds/:id` (`membreController.plafonds`).
- **Étape 4, fonctionnalité 4 — FAITE le 2026-11-27 (non commitée ; serveur : `famille-dotation` 6 / 6 ; `carte-lecture`, `famille-plafonds`, `carte-comptes`, `scan-api` OK ; aucun SQL)** : dotation de la famille à la caisse.
  - **décisions (2026-11-27)** : 1. la quantité compte comme **prise dès le bon** imprimé à la caisse (pas au scan de l'usine) ; 2. dotent : **caissier, gestionnaire, admin** (droit `cartes.doter`) ; 3. **« Annuler le bon »** : admin et gestionnaire (droit `cartes.annuler`), motif obligatoire, **tant que l'usine n'a rien remis** ; bon annulé + dotation annulée (ligne inverse) : la quantité redevient disponible ; 4. **remise partielle** à l'usine : le reste du bon reste valable (même bon), la quantité reste comptée ; 5. **« Réimprimer »** (même bon, même QR) ;
  - fiche famille de « Lire une carte » : champ **quantité** (au plus ce qu'il peut prendre) + « Doter et imprimer le bon » (absent si bloqué) ; **derniers bons** (date, bon, quantité, remis à l'usine, état, Réimprimer, Annuler) ; messages de la caisse affichés ;
  - bon (`origine_type` `carte_famille`, `origine_id` = membre, `id_carte`, bénéficiaire « Famille — Nom ») + ligne `dotation` dans la même transaction (`services/carteOperations.js` : `doterAvecBon`, `bonFamille`, `annulerBonFamille`) ; routes `POST /caisse-cartes/doter`, `GET /caisse-cartes/bon/:id` (bon A5 : QR, quantité, membre, déjà remis / reste, **récapitulatif** plafond / déjà pris / reste par période, « BON ANNULÉ »), `POST /caisse-cartes/bon/:id/annuler` ; vue `cartes/bon_famille.ejs`.
- **Étape 4, fonctionnalité 5 — FAITE le 2026-11-27 (non commitée ; serveur : `famille-exception` 6 / 6 ; `cartes`, `carte-comptes`, `carte-lecture`, `famille-dotation`, `famille-plafonds` OK ; aucun SQL)** : exception de l'admin pour la famille.
  - **décisions (2026-11-27)** : 1. **deux endroits** : page « Membres de la famille » (action « Accorder une exception », fenêtre avec l'historique) et **fiche de la carte à la caisse** quand un admin est connecté (formulaire mis en avant si le membre est bloqué) ; 2. **admin seul** (droit `cartes.exception` ; la page Membres est déjà réservée à l'admin) ; 3. l'admin peut **annuler** une exception, motif obligatoire, **même si elle a déjà servi** (ligne inverse ; le membre peut alors se retrouver bloqué) ; 4. **pas de limite**, seulement une **confirmation** si la quantité dépasse le plus grand plafond du membre ;
  - l'exception (quantité + motif obligatoire) compte dans le jour, la semaine et le mois **en cours** ; un membre **sans plafond** reste refusé (pas de formulaire d'exception sur la fiche dans ce cas) ;
  - historique (date, sachets, motif, par qui, « annulée par … : motif ») sur la fiche de la carte (5 dernières, visible de tous, bouton Annuler pour l'admin) et dans la fenêtre de la page Membres (10 dernières) ;
  - `services/carteOperations.js` : `exceptionsDuMembre`, `annulerException`, `membreDeLException` ; routes `POST /membres/exception/:id`, `POST /membres/exception/annuler/:mouvement` (`membreController`), `POST /caisse-cartes/exception`, `POST /caisse-cartes/exception/:id/annuler` (`carteCaisseController`) ; vues `membres/index.ejs`, `cartes/lire.ejs`.
- **Étape 4, fonctionnalité 6 — FAITE le 2026-11-27 (non commitée ; serveur : `famille-statistiques` 5 / 5 ; `famille-exception`, `famille-plafonds`, `famille-dotation`, `carte-lecture`, `pages` OK ; aucun SQL)** : statistiques de la famille.
  - **décisions (2026-11-27)** : 1. **admin seul** (droit `membres`) ; 2. chiffre principal = sachets **donnés à la caisse** (dotations non annulées, au jour du bon, comme les plafonds), avec **remis par l'usine** et **reste à remettre** (0 pour un bon clôturé) ; 3. membres **désactivés** affichés seulement s'ils ont quelque chose sur la période (badge « désactivé ») ; 4. **valeur estimée** au prix `PRIX_SACHET_ESTIME` de `config/constantes.js` (350 F, comme le ticket ; à titre indicatif, la famille ne paie pas) ; 5. **pas de graphique ni d'export Excel** pour l'instant, bouton **Imprimer** (menu et barre du haut masqués) ;
  - page `GET /membres/statistiques` (menu Paramètres → « Statistiques famille ») : période (aujourd'hui, cette semaine, ce mois par défaut, le mois dernier, période libre du … au … ; dates invalides → message et mois en cours) ; tableau par membre : bons, donnés, remis, reste à remettre, exceptions (non annulées), plafond du mois, valeur ; ligne **Total famille** ; bons annulés exclus ;
  - détail `GET /membres/statistiques/:id` (même période) : résumé, **bons** (date, numéro, quantité, remis, état, par qui ; annulés barrés avec le motif), **exceptions** (motif, par qui, annulée ou valable), retour à la famille ;
  - `services/statsFamille.js` (`lirePeriode`, `tableau`, `detail`), `membreController.statistiques` / `statistiquesMembre`, vues `membres/statistiques.ejs`, `membres/statistiques_membre.ejs`, `membres/_stats_periode.ejs`.
- **Étape 4, fonctionnalité 7 — FAITE le 2026-11-27 (non commitée ; serveur : `carte-chargement` 7 / 7 ; `ventes`, `caisse`, `cartes`, `carte-comptes`, `carte-lecture`, `famille-*`, `verifier-base`, `pages` OK ; SQL : section « Étape 4, fonctionnalité 7 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : chargement de la carte client.
  - **décisions (2026-11-27)** : 1. le chargement **est une vente**, de type `carte` (« Chargement carte ») : payée, comptée dans la caisse, les ventes et les rapports, **sans bon ni sortie de stock** (les sachets sortiront au retrait, qui ne sera pas une seconde vente) ; 2. **prix du sachet saisi** par le caissier, prérempli avec le dernier chargement du client, gardé sur la vente (prix figé) ; 3. **paiement total uniquement** ; 4. chargent : **caissier, gestionnaire, admin** (droit `cartes.charger`) ; 5. **reçu A5** (client, carte, date, sachets, prix, montant, ancien → nouveau solde, caissier ; pas de QR), réimprimable ; 6. **refus sur la carte du client « Anonyme »** (message : créer la fiche du client) ; 7. pas de minimum ni de maximum (entier ≥ 1) ;
  - fiche client de « Lire une carte » : formulaire « Charger la carte » (sachets, prix, montant calculé, confirmation) ; bouton « Reçu » sur les lignes de chargement ; refus si la journée du caissier est déjà clôturée, ou si la carte est désactivée ;
  - `services/carteOperations.js` : `chargerAvecVente` (vente + paiement + ligne `chargement` reliée à la vente, une transaction), `dernierPrixChargement`, `recuChargement` ; routes `POST /caisse-cartes/charger`, `GET /caisse-cartes/recu/:id` ; vue `cartes/recu_chargement.ejs` ;
  - page des ventes : badge « Chargement carte », pas de bouton Annuler, annulation refusée côté serveur (elle viendra avec la fonctionnalité 9) ; les formulaires de vente refusent un type autre que livrée / usine ; filtre « Chargement carte » ; libellé dans le rapport PDF ;
  - `models/vente.js` : `type_vente` ENUM + `carte` (aussi `ventes_annuler` en SQL).
- **Étape 4, fonctionnalité 8 — FAITE le 2026-11-27 (non commitée ; serveur : `carte-retrait` 6 / 6 ; `carte-chargement`, `carte-comptes`, `carte-lecture`, `famille-dotation`, `scan-api`, `bons`, `pages` OK ; aucun SQL)** : retrait avec la carte client.
  - **décisions (2026-11-27)** : 1. le solde est **débité dès le bon** imprimé (100 → 90) ; le **stock de l'usine ne bouge qu'au scan du bon** (confirmé par l'utilisateur) ; 2. **remise partielle** : le reste du bon reste valable (même bon), le solde de la carte ne bouge pas ; 3. **annuler le bon** : admin et gestionnaire (droit `cartes.annuler`), motif obligatoire, tant que l'usine n'a rien remis → bon annulé + retrait annulé (les sachets reviennent sur la carte) ; 4. retirent : **caissier, gestionnaire, admin** (droit `cartes.retirer`) ; 5. **pas de code PIN ni de limite par retrait** pour l'instant (la carte vaut comme de l'argent ; nom et téléphone affichés ; carte perdue → remplacement avec le solde) ; 6. bon imprimé : **ancien solde → retiré → reste sur la carte** + dernier chargement (le relevé complet viendra avec la fonctionnalité 9) ; 7. **solde épuisé** : pas de formulaire (« chargez la carte »), refus serveur au-delà du solde ;
  - **pas de vente** au retrait (l'argent est entré au chargement) ; bon `origine_type` `carte_prepaye` (`origine_id` et `id_client` = client, `id_carte`, bénéficiaire « Carte — Nom ») + ligne `retrait` dans la même transaction ;
  - fiche client de « Lire une carte » : formulaire « Retirer » (au plus le solde), **derniers bons** (Réimprimer, Annuler) ; bon A5 `cartes/bon_client.ejs` (QR, quantité, client, carte, déjà remis / reste sur ce bon, récapitulatif au moment du bon, « BON ANNULÉ ») ;
  - `services/carteOperations.js` : `retirerAvecBon`, `bonCarteClient`, `annulerBonCarteClient`, `derniersBonsClient` ; routes `POST /caisse-cartes/retirer`, `GET /caisse-cartes/bon-client/:id`, `POST /caisse-cartes/bon-client/:id/annuler`.
- **Étape 4, fonctionnalité 9 — FAITE le 2026-11-27 (non commitée ; serveur : `carte-releve` 7 / 7 ; `carte-chargement`, `carte-retrait`, `carte-lecture`, `carte-comptes`, `cartes`, `ventes`, `caisse`, `famille-dotation`, `scan-api`, `pages` OK ; aucun SQL)** : relevé et annulations de la carte client.
  - **décisions (2026-11-27)** : 1. relevé vu et imprimé par **caissier, gestionnaire, admin** (droit `cartes.lire`) ; 2. le relevé d'un client reprend **toutes ses cartes** (ancienne « remplacée » et nouvelle, avec les lignes de transfert) ; 3. **annuler un chargement : admin seul** (droit `cartes.annuler_chargement`), motif obligatoire ; 4. chargement **déjà utilisé en partie : refusé** (annuler d'abord le bon de retrait si l'usine n'a rien remis) ; 5. **pas de remboursement du reste d'une carte** pour l'instant (décision d'argent du patron) ; 6. **carte perdue contrôlée** par un test : bons de l'ancienne carte valables à l'usine, ancienne carte refusée, nouvelle carte avec le solde transféré ;
  - relevé `GET /caisse-cartes/releve/:client` (bouton « Relevé » sur la fiche client de « Lire une carte », action « Relevé de la carte » sur la page Clients) : période (tout par défaut, ce mois, le mois dernier, libre), une ligne par opération (date, chargement + montant payé, retrait + n° du bon, annulation + motif, transfert, entrée, sortie, **solde après**, par qui, badge « annulé »), en tête solde au début, chargé (et payé), retiré, solde à la fin ; Imprimer ; `services/carteReleve.js`, vue `cartes/releve.ejs` ;
  - annulation d'un chargement (`POST /caisse-cartes/chargement/:id/annuler`, depuis la fiche ou le relevé, avec confirmation) : ligne `annulation` (débit) + vente « carte » annulée **comme une vente normale** (copiée dans `ventes_annuler`, paiement retiré, vente supprimée), message « Rendez N F au client » ; refusée aussi si la carte a été remplacée ou si c'est déjà fait (`carteOperations.annulerChargement`) ;
  - attention (EJS) : `client` est une option d'EJS, ne jamais passer une variable nommée `client` à `res.render` (les vues de cartes reçoivent `titulaire`).
- **Étape 4, fonctionnalité 10 — FAITE le 2026-11-27 (non commitée ; aucun SQL ; **suites complètes lancées le 2026-11-27** : serveur 1001 tests, 1 échec corrigé — `usine-profil` attendait le menu Sachets sans « Tournées », visible par l'usine depuis l'Étape 3 F7 — puis 11 / 11 ; usine 108 unitaires + 1 Playwright ; revendeur 60)** : mise en déploiement des cartes. **Étape 4 terminée.**
  - **décisions (2026-11-27)** : 1. **dotation et retrait bloqués tant que `bonsActifs` est false** (ils créent des bons d'enlèvement) : message « … pas encore activés », pas de formulaire ; chargement, lecture et relevé restent possibles ; 2. **fiche séparée** `server/fiche-cartes.html` (A4, à côté du lecteur) ; 3. **script de contrôle en lecture seule** `node scripts/controleCartes.js` (soldes = relevé, membres actifs sans carte ou sans plafond, solde sur une carte remplacée ou désactivée, bons de cartes pas encore remis, interrupteur des bons) ; 4. prix de la valeur estimée (350 F) **à confirmer avec le patron** (noté dans la procédure) ; 5. **anciens PDF de cartes supprimés** (`BAMTI_Cartes_CLIENT_200.pdf`, `BAMTI_Cartes_FAMILLE_30.pdf`) ;
  - `commandes.txt`, « DÉPLOIEMENT GLOBAL » : SQL point p (Étape 4 F7), formation « Cartes », partie « CARTES — AVANT LE PREMIER JOUR » ;
  - tests des cartes qui créent des bons : `STOCK.bonsActifs = true` le temps du fichier (la copie du dépôt peut avoir false).
- **Documentation (2026-11-27 et 28)** : `fiche-deploiement.html` (racine) : fiche A4 à cocher du déploiement global (avant, veille, jour J en 14 points, premier jour, premières semaines, retour arrière ; cases gardées dans le navigateur), renvoyée depuis « DÉPLOIEMENT GLOBAL » de `server/commandes.txt`. **Trois documents Word** à la racine (choix de l'utilisateur : nouveau fichier pour la conception, texte précis sans captures, chapitre web « par menu + qui peut », 3e document = guide de formation court) : `Cahier_Conception_BAMTI.docx` (vue d'ensemble + 3 chapitres : serveur et web, « BAMTI Usine », revendeur ; anomalies connues), `Guide_Utilisateur_BAMTI.docx` (« Avant de commencer » + 3 chapitres, fonctionnalité par fonctionnalité : qui, où, avant, étapes, après, messages), `Guide_Formation_Rapide_BAMTI.docx` (une partie par poste). L'ancien « BAMTI — Stock d'eau réel… .docx » est gardé ; l'ancien `Guide_Application_Revendeur_BAMTI.docx` (dépassé) a été **supprimé le 2026-12-03** (accord de l'utilisateur ; récupérable dans Git). Sources balisées et outil de génération (docx-js + Word pour le sommaire et le PDF) : **`docs/generation/`** (mode d'emploi : `docs/generation/LISEZMOI.md`) — à mettre à jour avec chaque fonctionnalité qui change un écran.
- **Anomalies relevées en lisant le code (2026-11-28), À TRAITER** (détail : cahier de conception, sections 1.23, 2.14, 3.13) : **A1** « Accès refusé » redirige vers `/dashboard/index`, page inexistante (erreur ; boucle possible pour usine et magasinier) ; **A3** filtrage des ventes et des dépenses par dates probablement cassé (format) ; **A5** annuler une vente / un chargement après la clôture ne corrige pas la journée clôturée ; **A6** routes de création / suppression des commandes et tickets sans vérification du droit fin ; **A8** pas de bouton « Modifier » pour commandes et tickets ; **A9** « Remettre le bon » (tickets) réservé au profil caissier ; **A11** fautes dans des messages ; magasinier sans droit `mdp` ; liens « Modifier » de Matériel / Profils vers des routes inexistantes ; application revendeur : **B1** hors ligne non déclenché avec Wi-Fi sans Internet, **B2** ancien mot de passe encore valable hors ligne après un changement, **B3** quantités à virgule (**corrigée le 2026-12-04**), **G1** éléments refusés bloqués (**corrigée le 2026-12-04**), **G2** pas de clôture sans chargement, **R1** téléphone partagé entre revendeurs. **A4** (badge « annulé » sur la fiche carte) corrigée le 2026-11-28.
- **Après l'Étape 4 (2026-11-30)** : Paie → Salaires de base : colonne « Profil » (`montant-personnel` 1 / 1) ; Paie → Avances & retenues : **relevé de salaire du mois** par agent (bloc « Relevés du mois », relevé A5, « Imprimer tous les relevés » ; provisoire puis chiffres figés après la génération de la paie ; `services/releveSalaire.js` ; `releve-salaire` 7 / 7). Correction de A4 (badge « annulé » sur la fiche carte) le 2026-11-28.
- **Projet « commandes livrées par les revendeurs » (décisions du 2026-12-03)** : le revendeur prend en charge une commande et la **livre avec ses propres sachets** (chargés le matin) : la livraison = une **vente du revendeur** liée à la commande ; impayé = dette du client ; « BAMTI Usine » ne change pas. Découpage : 1. serveur : prise en charge ; 2. serveur : livraison ; 3. web : commandes ; 4. application : « Commandes à livrer » ; 5. application : livrer ; 6. mise en déploiement.
  - **Fonctionnalité 1 — FAITE le 2026-12-03 (non commitée ; serveur : `commandes-revendeur` 8 / 8 ; `commandes-bons`, `mobile-journee`, `journee-revendeur`, `retour-revendeur`, tournées, `verifier-base`, `pages` OK ; SQL : section « Commandes livrées par les revendeurs, fonctionnalité 1 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : prise en charge.
    - **décisions** : historique dans `commande_prises` (prise / renoncée / libérée / livrée, qui, quand, motif) ; commandes **en retard** prenables ; **pas de limite** de nombre ; libérer = **admin, gestionnaire** (motif, droit `commandes.gerer`) ; une commande prise **ne se modifie, ne s'annule, ne se valide pas** et ne part pas dans une tournée (refus serveur) ;
    - disponibles : « en attente », du jour ou en retard, **bon intact** (rien n'est parti : pas de mélange avec une livraison partielle par tournée), sur aucune feuille non rentrée, prises par personne ; prise : Internet, verrou (commande, bon, journée), journée du jour **chargée et ouverte**, reste à vendre ≥ reste du bon **en entier** ; quantité réservée (`commandes.quantite_prise`) : **reste à vendre = chargé − vendu − réservé** (`journeeRevendeur.etat`, ventes limitées d'autant) ; renoncer (le revendeur) ; libération automatique à la **clôture** (`cloturer` renvoie `commandesLiberees`) ;
    - `services/commandesRevendeur.js`, `models/commande_prise.js`, colonnes `commandes.id_revendeur_prise`, `date_prise`, `quantite_prise` ; API `GET /api/mobile/commandes`, `POST /api/mobile/commandes/:id/prendre`, `/renoncer` (`mobileCommandesController`) ; état de la journée : `reserve_commandes` ; web `POST /commandes/liberer/:id` (bouton à l'écran : fonctionnalité 3) ; `tournees.bonsPrisParRevendeur`.
  - **Fonctionnalité 2 — FAITE le 2026-12-03 (non commitée ; serveur : `commandes-revendeur` 13 / 13 ; `revendeur-sync`, `mobile-journee`, `journee-revendeur`, `retour-revendeur`, `commandes-bons`, `tournees-commandes`, `scan-anomalies`, `mobile-auth`, `verifier-base`, `pages` OK ; SQL : section « … fonctionnalité 2 » de `commandes.txt`, passée sur bamti_test, À PASSER sur bamti_gestion)** : livraison.
    - **décisions** : livraison faite hors ligne alors que la commande a été **libérée** entre-temps (toujours en attente, bon intact) → **acceptée « à vérifier »** (page « À vérifier », section « Commandes livrées après leur libération », « Marquer vérifiée » ; compte dans la pastille) ; **refusée** si livrée / annulée, sachets partis, sur une feuille ou prise par un autre revendeur ; le serveur **impose client, quantité réservée, prix de la commande et type « livrer »** ; commande « livrée » **dès la réception** ; annulation d'une livraison : pas dans ce projet (annuler la vente après la clôture, comme toute vente) ;
    - la vente arrive par `POST /api/mobile/sync` avec `id_commande` ; « Pas payé » = vente « echellonner » sans paiement (déjà comptée dans les redevables) ; commande : `statut` « livrée », `livreur` « Nom (revendeur) », `id_vente_tmp` ; bon de la commande **clôturé** ; historique « livree » (+ `anomalie`) ; la vente compte dans sa journée (vendu, encaissé, remise, validation à la clôture, gain) ; `GET /api/mobile/restore` renvoie `id_commande` ;
    - `commandesRevendeur.preparerLivraison` / `terminerLivraison` / `livraisonsAVerifier`, `journeeRevendeur.verifierVente({ saufCommande })`, `suiviRevendeurController.verifierLivraison` (`POST /revendeurs/verifier/livraison/:id`) ; colonnes `ventes_tmp.id_commande`, `commandes.id_vente_tmp`, `commande_prises.anomalie…`.
  - **Fonctionnalité 3 — FAITE le 2026-12-03 (non commitée ; serveur : `commandes-revendeur` 16 / 16 ; `commandes-bons`, tournées, `pages` OK ; aucun SQL)** : commandes sur le web.
    - **décisions** : badge vu par **tous** ceux qui voient les commandes, « Libérer » pour admin et gestionnaire ; **paiement** d'une commande livrée par un revendeur affiché dans la liste (« Payé », « Payé en partie : reste … », « Pas payé (…) » ; paiements du téléphone, puis de la vente officielle après la clôture, versements web compris) ; **historique dans une fenêtre** (« Actions » → « Historique ») ; **pas de filtre** pour l'instant ; « Libérer » aussi depuis **« Commandes du jour »** (retour sur la page) ;
    - « Gestion des commandes » : badge « Prise en charge par … (revendeur) — depuis HH:MM », Valider / Annuler remplacés par « Prise par un revendeur » ; « Commandes du jour » : case grisée « Prise par … (revendeur) » + « Libérer » ;
    - `commandesRevendeur.infosDesCommandes`, partiel `views/commandes/_liberer.ejs` (fenêtre, motif obligatoire), `commandes/index.ejs` (badge, paiement, historique), `commandes/jour.ejs`.
  - **Fonctionnalité 4 — FAITE le 2026-12-03 (non commitée ; application revendeur : 65 tests dont `commandesStore.spec.ts` 5, `vue-tsc` OK ; aucun SQL)** : écran « Commandes à livrer ».
    - **décisions** : **sans réseau**, dernière liste affichée (bandeau « Pas de réseau : liste de HH:MM… », boutons grisés) et « Mes commandes » gardé sur le téléphone **par revendeur** (clé `bamti_commandes`) ; **pas chargé** : liste visible, « Je prends en charge » grisé ; **pas de mise à jour automatique** (ouverture, tirer vers le bas, après une action) ; le menu affiche le **nombre de mes commandes** ; téléphone du client **cliquable** ;
    - menu « Commandes à livrer » (route `/commandes`, `views/CommandesPage.vue`) : « Mes commandes » (« Je renonce ») et « Commandes disponibles » (« En retard », « Je prends en charge » avec confirmation) ; reste à vendre affiché « en plus des N réservés » ; « Ma journée » : « En plus, N sachet(s) réservé(s) pour vos commandes à livrer » ;
    - **reste à vendre du téléphone = chargé − vendu − réservé** (`decisionVente(…, reserve)`, `journeeStore.reserveCommandes` : liste des commandes si plus récente que l'état du jour, sinon `reserve_commandes` du serveur) ; `stores/commandesStore.ts`, `mobileDataService.commandes / prendreCommande / renoncerCommande`, types `CommandeRevendeur`, `CommandesResponse`.
  - **Fonctionnalité 5 — FAITE le 2026-12-03 (non commitée ; application revendeur : 68 tests dont `commandesStore.spec.ts` 8, `vue-tsc` OK ; serveur : `commandes-revendeur` 16 / 16 ; aucun SQL)** : livrer depuis l'application.
    - **décisions** : fenêtre **préremplie et non modifiable** (client, quantité, prix) ; **« Pas payé »** sans montant **seulement pour une commande** (ventes normales inchangées) ; la commande **quitte « Mes commandes » dès « Livrée »**, même hors ligne (+ « N commande(s) livrée(s) aujourd'hui ») ; refus plus tard par le serveur : ligne d'état du menu + appeler le gestionnaire (le problème général des ventes refusées bloquées — G1 — sera traité **à part**, après ce projet) ; pas de livraison après la clôture ;
    - « Mes commandes » → **« Livrée »** → fenêtre « Livrer la commande » (« Payé tout » / « Payé une partie » + montant / « Pas payé », observation) → confirmation → `commandesStore.livrer` : vente « livrer » avec `id_commande` (`dataStore.addVenteOffline`), versement du payé, envoi automatique habituel ; la réservation devient une vente (reste à vendre inchangé) ; une commande livrée ici ne revient pas dans la liste tant que le serveur ne l'a pas reçue ;
    - `id_commande` dans `LocalVente`, `PendingVentePayload`, `SyncVente` et l'envoi (`syncPendingData`) ; serveur : fiche de commande avec `id_client`.
  - **Fonctionnalité 6 — FAITE le 2026-12-03 (non commitée ; aucun SQL de plus)** : mise en déploiement. **Projet terminé.**
    - `server/commandes.txt`, « DÉPLOIEMENT GLOBAL » : SQL points **q** et **r** (fonctionnalités 1 et 2), formation « commandes livrées par les revendeurs », contrôle du premier jour ; `fiche-deploiement.html` : case D13 ;
    - documents Word refaits à la racine : **Guide_Utilisateur_BAMTI.docx** (1.4 « Commandes prises ou livrées par un revendeur », « Libérer », « À vérifier » ; 3.9 « Livrer des commandes avec vos sachets », menu ; 84 pages), **Guide_Formation_Rapide_BAMTI.docx** (gestionnaire : « Libérer » ; revendeur : livrer une commande), **Cahier_Conception_BAMTI.docx** (1.7 « Commandes livrées par les revendeurs ») ; sources balisées et outil de génération dans le dossier de travail de la session (non conservés dans le projet) ;
    - **nouvelle APK revendeur** à fabriquer par l'utilisateur au déploiement (`npm run apk` dans `revendeur/`, clé de signature exigée).
- **Correction G1 « envois refusés » (décisions du 2026-12-03)** : un élément refusé à la synchronisation restait à vie sur le téléphone et bloquait la clôture. Page web « Envois refusés » (gestionnaire, admin, pastille) : **« Forcer l'acceptation »** (seulement reste à vendre insuffisant et livraisons de commande, marqué « à vérifier ») ou **« Rejeter »** + motif (argent remis au gestionnaire, qui saisit sur le web) ; téléphone : élément en rouge, plus de renvoi en boucle, retiré après la décision, clôture bloquée tant qu'un refus attend (message clair), le revendeur ne retire rien lui-même ; corriger aussi B3 (quantités à virgule). Découpage : 1. serveur : garder les refus ; 2. web : page « Envois refusés » ; 3. application ; 4. déploiement.
  - **Fonctionnalité 1 — FAITE le 2026-12-03 (non commitée ; serveur : `envois-refuses` 4 / 4 ; `revendeur-sync`, `mobile-journee`, `commandes-revendeur`, `journee-revendeur`, `verifier-base` OK ; SQL : section « Envois refusés (correction G1), fonctionnalité 1 » de `commandes.txt` (point **s**), passée sur bamti_test, À PASSER sur bamti_gestion)** : garder les refus.
    - **décisions** : **une ligne par élément** (uuid) avec nombre d'envois et dernier envoi ; **dernier motif** gardé ; lignes **gardées pour toujours** ; **tout le contenu envoyé** gardé (JSON) ;
    - `POST /api/mobile/sync` : chaque vente / versement refusé est noté (`services/envoisRefuses.js`, table `envois_refuses`, modèle `EnvoiRefuse`) et la réponse ajoute `resultats.refuses` (`{ uuid, type, statut, motif, motif_decision }`) ; `erreurs` inchangé (anciennes versions) ; élément **rejeté** → renvoyé « rejetee » sans être enregistré ; versement d'une vente rejetée → rejeté aussi ; élément refusé puis passé à un nouvel envoi → « acceptee » (« Acceptée à un nouvel envoi »).
  - **Fonctionnalité 2 — FAITE le 2026-12-03 (non commitée ; serveur : `envois-refuses` 9 / 9 ; `revendeur-sync`, `mobile-journee`, `commandes-revendeur`, `scan-anomalies`, `retour-revendeur`, `usine-profil`, `pages`, `verifier-base` OK ; SQL : section « … fonctionnalité 2 » (point **t**), passée sur bamti_test, À PASSER sur bamti_gestion)** : page « Envois refusés ».
    - **décisions** : **forcer** seulement si reste à vendre insuffisant (« il ne reste que ») ou livraison de commande refusée (« … voyez le gestionnaire » + `id_commande`) — la livraison forcée devient une **vente normale sans toucher à la commande** ; jamais pour journée clôturée, quantité invalide, versement > reste, client introuvable ; vente rejetée avec argent encaissé : la page dit « Le revendeur a encaissé N F… récupérez l'argent et enregistrez la vente sur le web » ; droit **`revendeurs.envois`** (admin, gestionnaire), menu Revendeurs → « Envois refusés » + pastille `envoisRefuses` ; envois forcés vérifiés par l'admin dans **« À vérifier »** (partie « Envois forcés par le gestionnaire », compte dans la pastille) ; le revendeur est prévenu dans l'application (fonctionnalité 3) ;
    - `envoisRefuses.pourLaPage / forcer / rejeter / forcesAVerifier / marquerForceVerifie / estForcable` ; forcer = `VenteTmp` comme à la synchronisation (refusé si la journée est clôturée) puis ligne « acceptee » (`decide_par`) ; rejeter = motif obligatoire, versements de la vente rejetés aussi ; routes `GET /revendeurs/envois-refuses`, `POST …/:id/forcer`, `…/:id/rejeter`, `POST /revendeurs/verifier/envoi/:id` ; vue `revendeurs/envois_refuses.ejs` ; colonnes `envois_refuses.verifie_par`, `verifie_le`, `verifie_commentaire`.
  - **Fonctionnalité 3 — FAITE le 2026-12-04 (non commitée ; application revendeur : 74 tests dont `envoisRefuses.spec.ts` 7, `vue-tsc` OK ; aucun SQL)** : application revendeur.
    - **décisions** : rejet → **fenêtre à l'ouverture de « Ma journée »** puis carte « Mes alertes du jour » (`stores/alertesStore.ts`, clé `bamti_alertes`, 30 jours) ; la décision est demandée **avec l'envoi automatique** (toutes les 5 min), à l'ouverture de « Ma journée » et avec « Synchroniser » (l'élément refusé repart dans l'envoi : c'est la réponse du serveur qui donne la décision) ; argent d'une vente / d'un versement rejeté **retiré de « Argent encaissé »** (le message dit de le remettre au gestionnaire) ; anciennes versions : comportement inchangé, **mettre à jour tous les téléphones** au déploiement ;
    - `dataStore.envoyerFile` lit `resultats.refuses` (`appliquerRefus`) : en attente → statut **`refusee`** + `motif_refus` (étiquette rouge « Refusée » dans les ventes et les paiements) ; rejeté → retiré des ventes / paiements et de la file (versements de la vente aussi) + alerte ; accepté ensuite → « Envoyée » ; avec un serveur récent, les erreurs « Vente du … » / « Versement de … » ne sont plus des erreurs (`ResultatEnvoi.refusees`, `rejetes`) ; `dataStore.getRefuseesCount()` ;
    - menu : « ⛔ N envoi(s) refusé(s) : appelez le gestionnaire » ; « Ma journée » : carte rouge ; **clôture** : « Clôture impossible : N vente(s) ou versement(s) refusé(s) attend(ent) la décision du gestionnaire… » ; bouton « Synchroniser » : message des refus et des rejets ;
    - **B3** corrigé : quantité à virgule refusée à la saisie (`ClientsPage`, `dataStore.addVenteOffline`).
  - **Fonctionnalité 4 — FAITE le 2026-12-04 (non commitée ; aucun SQL de plus)** : mise en déploiement. **Correction G1 terminée.**
    - `server/commandes.txt`, « DÉPLOIEMENT GLOBAL » : SQL points **s** et **t**, formation « ENVOIS REFUSÉS » (gestionnaire / admin, revendeurs), **tous les téléphones avec la nouvelle application**, contrôle du premier jour ; `fiche-deploiement.html` : case D14 ;
    - documents Word refaits (sources `docs/generation/`) : guide utilisateur (web : « Envois refusés », « À vérifier » → « Envois forcés » ; revendeur : messages « Refusée » / rejet / clôture ; 85 pages), guide de formation (gestionnaire : « Envois refusés » ; resserré à 10 pages), cahier de conception (module « Envois refusés », B3 et G1 marqués corrigés ; 52 pages).
- **Prochaines corrections, expliquées le 2026-12-04, REPORTÉES (« on va gérer ça après »)** : rien de codé, aucun SQL prévu. À reprendre dans cet ordre, une par une, avec tests, docs et compte rendu.
  - **Groupe 1, site web** (peut partir au déploiement global, sans nouvelle application) :
    - **A1** « Accès refusé » : `middleware/autorise.js` redirige vers `/dashboard/index` (inexistante ; seule `/dashboard/index/mois/année` existe) → page d'erreur, boucle « trop de redirections » pour usine et magasinier. **Proposé** : rediriger vers la **page d'accueil** (visible par tous) avec le message « Accès refusé… » ; test.
    - **A9** « Remettre le bon » (Tickets) visible seulement pour le profil caissier (la vue teste le profil, pas un droit). **Proposé** : un **droit « Remettre le bon »** pour caissier, gestionnaire et admin (règle « l'admin et le gestionnaire font tout ce que fait la caissière »), **vérifié aussi par le serveur**.
    - **A3** filtrage par dates des **ventes** et des **dépenses** cassé (**confirmé**) : `<input type="date">` envoie « AAAA-MM-JJ », `convertToISO` (venteController, depenseController) découpe sur « / » → date invalide. **Proposé** : accepter les deux formats ; un test par page.
  - **Groupe 2, application revendeur** (à grouper avec la nouvelle APK déjà prévue : commandes + envois refusés) :
    - **B1** Wi-Fi sans Internet : « Impossible de joindre le serveur », pas de connexion hors ligne (le téléphone se croit connecté). **Proposé** : si le serveur ne répond pas, **essayer tout seul la connexion hors ligne** ; tests.
    - **B2** ancien mot de passe encore valable hors ligne après un changement / une remise à zéro : l'application lit `users` alors que le serveur renvoie `offline_users`. **Proposé** : lire le bon champ et **mettre à jour la copie à chaque connexion en ligne** ; tests.
    - **G2** revendeur **pas chargé** qui a encaissé d'anciennes dettes : aucun bouton pour clôturer, l'argent n'arrive pas dans « À recevoir » (le serveur sait déjà clôturer sans chargement). **Proposé** : afficher **« Clôturer ma journée »** aussi quand il n'est pas chargé **mais a encaissé** ce jour-là, même écran de remise ; tests.
  - Autres anomalies encore ouvertes (non proposées pour l'instant) : A5, A6, A8, A11, R1 (voir la ligne « Anomalies relevées… »).
- **En cours** : rien de commencé. Reste aussi le **déploiement global** (procédure de `server/commandes.txt`), de la main de l'utilisateur.
- **Reste à faire, dans l'ordre** : mise à jour des documents ; puis **Étape 2** (application de scan, § 5.6, avec chargement et retour du soir des revendeurs) ; **Étape 3** (tournées, commandes, tickets ; QR de tournée sur la liste imprimée des réservations) ; **Étape 4** (cartes : lecture à la caisse, famille, prépayé) ; **mise en service et déploiement global** (§ 5.8 et « DÉPLOIEMENT GLOBAL » de `commandes.txt`, avec le RAPPEL sur les réservations non livrées).
- **Fait et commité (avant le 2026-11-25)** : Étape 0 du stock réel ; synchronisation revendeur par uuid (non déployée) ; tests automatiques serveur et app.
- **À faire de mon côté (utilisateur)** :
  - ~~SQL uuid, vue `situation_detail_vente`, tables `cartes` / `membres_famille`, « annulation d'une perte » sur `bamti_gestion`~~ : **faits** (vérifiés le 2026-11-25) ;
  - **exécuter sur `bamti_gestion` le SQL « Étape 1 bis : la journée du revendeur »** (fin de `commandes.txt`) — déjà fait sur `bamti_test` ;
  - **commiter** (cartes + Étape 1 + Étape 1 bis complète) ;
  - **exécuter sur `bamti_gestion` le SQL « Nouveau profil usine »** (fin de `commandes.txt`), puis **créer un compte « usine »** pour les tests ;
  - ~~SQL « Étape 1 bis » et « F9 : vérifications » sur `bamti_gestion`~~ : **faits** (vérifié le 2026-11-26, `verifierBase` : tout est en place) ;
  - remettre `bonsActifs: false` dans `server/config/stock.js` avant tout déploiement (il est à `true` pour les essais) ;
  - plus tard : déployer la sync uuid en suivant `commandes.txt` (sera remplacée par le déploiement de l'Étape 1 bis, F10).
- **Façon de travailler sur chaque fonctionnalité** : je l'explique (avec les points à trancher) → l'utilisateur répond et dit « GO » → je code, j'écris les tests, je mets à jour PROMPT_00.md, `tests/LISEZMOI.md` et `commandes.txt` (SQL, exécuté aussi sur `bamti_test`) → j'explique comment tester à la main. Les tests : l'utilisateur les lance, sauf s'il me demande de les lancer.
- **Prochaine action proposée** : commiter ; **Étape 2, fonctionnalité 2** (routes API des revendeurs) ; mise à jour des documents quand l'utilisateur le voudra.
- **Règle des tests (2026-11-26)** : je lance seulement les tests de la fonctionnalité que je viens de coder ; l'utilisateur lance lui-même la suite complète (`npm test`).

**Avant de répondre** :
1. Lis ta mémoire du projet.
2. Fais un `git status` / `git log -5`.
3. Vérifie l'état du code pour savoir si des étapes ont avancé depuis ce prompt.
4. Résume-moi en quelques lignes où on en est et propose la prochaine action, sans coder avant mon feu vert.
