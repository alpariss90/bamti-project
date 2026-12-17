# Génération des documents Word

Sources des trois documents de la racine du projet :

| Document | Sources |
|---|---|
| `Guide_Utilisateur_BAMTI.docx` | `guide-0-intro.txt` + `guide-1-web.txt` + `guide-2-usine.txt` + `guide-3-revendeur.txt` (assemblés dans cet ordre) |
| `Cahier_Conception_BAMTI.docx` | `conception.txt` |
| `Guide_Formation_Rapide_BAMTI.docx` | `formation.txt` |

Le balisage (titres, listes, encadrés, tableaux) est décrit en tête de `generer.js`.

## Refaire un document

Depuis ce dossier, dans Git Bash (une seule fois : `npm install docx@9.5.1` ; le dossier `node_modules` n'est pas suivi par Git) :

```bash
cat guide-0-intro.txt guide-1-web.txt guide-2-usine.txt guide-3-revendeur.txt > guide.txt
node generer.js guide.txt Guide_Utilisateur_BAMTI.docx
node generer.js conception.txt Cahier_Conception_BAMTI.docx
node generer.js formation.txt Guide_Formation_Rapide_BAMTI.docx
```

Puis, avec Word installé, remplir le sommaire et fabriquer le PDF :

```bash
powershell -ExecutionPolicy Bypass -File finaliser.ps1 Guide_Utilisateur_BAMTI.docx
```

`morceaux.ps1 <fichier.docx> 8` exporte le document en PDF de 8 pages (pour relire). Copier ensuite le `.docx` à la racine du projet.
