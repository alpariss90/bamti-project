// Onglets du bas, affichés selon les droits renvoyés à la connexion (config/permissions.js du serveur).
// « pret » = écran fait (tous depuis la fonctionnalité 7 de l'Étape 2).
export interface Onglet {
  nom: string;
  titre: string;
  chemin: string;
  droits: string[]; // l'un de ces droits suffit ; vide = tout le monde
  pret: boolean;
}

export const ONGLETS: Onglet[] = [
  { nom: 'accueil', titre: 'Accueil', chemin: '/onglets/accueil', droits: [], pret: true },
  { nom: 'scanner', titre: 'Scanner', chemin: '/onglets/scanner', droits: ['scan.consulter'], pret: true },
  // « Livraisons » : revendeurs et tournées (Étape 3 F6) ; le nom technique reste « revendeurs »
  { nom: 'revendeurs', titre: 'Livraisons', chemin: '/onglets/revendeurs', droits: ['scan.consulter'], pret: true },
  {
    nom: 'stock',
    titre: 'Stock',
    chemin: '/onglets/stock',
    droits: ['stock_sachet.produire', 'stock.perte', 'stock.inventaire'],
    pret: true,
  },
  { nom: 'moi', titre: 'Moi', chemin: '/onglets/moi', droits: [], pret: true },
];

export const ongletsVisibles = (droits: string[]): Onglet[] =>
  ONGLETS.filter((o) => o.droits.length === 0 || o.droits.some((d) => droits.includes(d)));

export const ongletPermis = (nom: string, droits: string[]): boolean =>
  ongletsVisibles(droits).some((o) => o.nom === nom);
