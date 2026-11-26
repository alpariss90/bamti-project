// Textes imprimés sur les cartes à code-barres (views/cartes/impression.ejs).
// Pour changer une adresse, un numéro ou une couleur : modifier ici, rien d'autre.
module.exports = {
  entreprise: {
    nom: 'Entreprise BAMTI',
    marque: 'BAMTI',
    sousTitre: 'Eau minérale',
    slogan: 'Eau minérale à la portée de toutes les bourses',
    sloganLogo: 'Eau de source pour toutes les populations',
    adresse: 'SONUCI Koubia, Niamey',
    telephones: '99 58 21 58 · 90 23 11 23',
    nif: 'NIF : 64750/P',
    bandeau: 'Présentez cette carte à chaque passage en caisse',
  },

  // Un modèle par type de carte (maquettes : public/images/Carte … Recto/Verso.png)
  modeles: {
    client: {
      badge: 'CARTE CLIENT',
      libelleNom: 'NOM DU CLIENT',
      note: 'Carte personnelle. En cas de perte, merci de nous contacter.',
      mention: 'CLIENT',
      couleur: '#0d4c8b',        // bandeaux, titres
      couleurFoncee: '#0a3d70',
      accent: '#3aa0f0',         // filet sous le code-barres, trait sous le titre
      fondClair: '#e8f2fc',      // panneau du logo
    },
    famille: {
      badge: 'CARTE FAMILLE',
      libelleNom: 'NOM DU MEMBRE',
      note: 'Carte personnelle. En cas de perte, merci de nous contacter.',
      mention: 'FAMILLE',
      couleur: '#b4500f',
      couleurFoncee: '#94400a',
      accent: '#f5b335',
      fondClair: '#fdf1e4',
    },
  },
};
