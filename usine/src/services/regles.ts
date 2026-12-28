// Règles d'affichage et de saisie des bons (testées dans tests/unit/regles.spec.ts)
import type { Bon, StatutBon } from './bons';
import { formaterNombre } from './stock';

// Alerte de double remise : dernier retrait de ce bon il y a moins de 30 minutes (décision du 2026-11-26).
// Simple alerte : le retrait reste possible.
export const DELAI_DOUBLE_REMISE_MS = 30 * 60 * 1000;

export function alerteDoubleRemise(bon: Pick<Bon, 'dernier_retrait'>, maintenant = Date.now()): string | null {
  const d = bon.dernier_retrait;
  if (!d) return null;
  const ecart = maintenant - new Date(d.date).getTime();
  if (Number.isNaN(ecart) || ecart < 0 || ecart >= DELAI_DOUBLE_REMISE_MS) return null;
  const minutes = Math.max(1, Math.round(ecart / 60000));
  return `Déjà ${d.quantite} sachet(s) retiré(s) il y a ${minutes} min${d.par ? ` par ${d.par}` : ''}.`;
}

// Pourquoi on ne peut pas retirer (bandeau rouge) ; null si le retrait est possible
export function blocageRetrait(bon: Pick<Bon, 'statut' | 'reste' | 'est_revendeur' | 'est_sortie'>): string | null {
  if (bon.est_revendeur) return 'Bon de revendeur : le chargement se fait dans l’onglet Revendeurs, en totalité.';
  if (bon.est_sortie) {
    return 'Bon de sortie chauffeur : le chargement et le retour se font dans Livraisons → Sorties, en totalité, avec la connexion.';
  }
  if (bon.statut === 'annule') return 'Bon annulé (vente annulée) : plus aucun retrait.';
  if (bon.statut === 'cloture') return 'Bon clôturé : plus aucun retrait.';
  if (bon.statut === 'solde' || bon.reste <= 0) return 'Bon soldé : tous les sachets ont déjà été retirés.';
  return null;
}

// Peut-on ramener des sachets sur ce bon ? (déjà retirés, ni clôturé ni de revendeur)
export const retourPossible = (
  bon: Pick<Bon, 'statut' | 'quantite_enlevee' | 'est_revendeur' | 'est_sortie'>,
): boolean => !bon.est_revendeur && !bon.est_sortie && bon.statut !== 'cloture' && bon.quantite_enlevee > 0;

// Quantité saisie : entier entre 1 et max ; renvoie le message d'erreur ou null
export function erreurQuantite(valeur: unknown, max: number, action: 'retirer' | 'ramener'): string | null {
  const texte = String(valeur ?? '').trim();
  const n = Number(texte);
  if (!texte || !Number.isInteger(n) || n <= 0) return 'Tapez un nombre entier de sachets.';
  if (n > max) {
    return action === 'retirer'
      ? `Il ne reste que ${max} sachet(s) sur ce bon.`
      : `Seulement ${max} sachet(s) ont été retirés sur ce bon.`;
  }
  return null;
}

// Motif du retour : obligatoire, choix rapide ou texte libre pour « Autre »
export const MOTIFS_RETOUR = ['Erreur au retrait', 'Le client a rendu des sachets', 'Autre'] as const;

export function motifRetour(choix: string, precision: string): string | null {
  if (!choix) return null;
  if (choix === 'Autre') {
    const p = precision.trim();
    return p ? `Autre : ${p}` : null;
  }
  return choix;
}

export const LIBELLE_STATUT: Record<StatutBon, string> = {
  ouvert: 'Ouvert',
  partiel: 'Retrait partiel',
  solde: 'Soldé',
  annule: 'Annulé',
  cloture: 'Clôturé',
};

export const COULEUR_STATUT: Record<StatutBon, string> = {
  ouvert: 'bleu',
  partiel: 'orange',
  solde: 'vert',
  annule: 'rouge',
  cloture: 'indigo',
};

export const LIBELLE_MOUVEMENT: Record<string, string> = {
  enlevement: 'Retrait',
  retour: 'Retour',
  perte: 'Perte',
  ajustement: 'Inventaire',
  production: 'Production',
  depart_tournee: 'Départ tournée',
  retour_tournee: 'Retour tournée',
};

export const libelleMouvement = (type: string): string => LIBELLE_MOUVEMENT[type] || type;

export const heure = (date: string): string =>
  new Date(date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export const dateHeure = (date: string): string =>
  new Date(date).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// ── Revendeurs (fonctionnalité 6) ────────────────────────────────────────────

// Entier positif ou nul (« 0 » accepté) ; null si vide ou invalide
export function entierOuNul(valeur: unknown): number | null {
  const texte = String(valeur ?? '').trim();
  if (!texte) return null;
  const n = Number(texte);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export interface SaisieRetour {
  ramene: unknown;
  bonusRamene: unknown;
  bonus: 'correct' | 'manque' | '';
  manqueBonus: unknown;
}

export interface CalculRetour {
  complet: boolean; // tous les champs sont valides : on peut enregistrer
  erreur: string | null; // premier champ à corriger (affiché seulement à l'envoi)
  manqueSachets: number;
  manqueBonus: number;
  dette: number;
  surplus: number;
  anomalie: boolean;
}

// Calcul en direct du retour du soir : MÊMES RÈGLES que le serveur (services/journeeRevendeur.enregistrerRetour)
//   attendu = max(chargé − vendu, 0) (= doit_ramener) ; manque = max(attendu − ramené, 0)
//   surplus = max(ramené − attendu, 0) + max(bonus ramené − bonus, 0) ; dette = manque + manque sur le bonus
export function calculRetour(attendu: { doit_ramener: number; bonus: number }, s: SaisieRetour): CalculRetour {
  const ramene = entierOuNul(s.ramene);
  const bonusRamene = entierOuNul(s.bonusRamene);
  const manqueSaisi = String(s.manqueBonus ?? '').trim() === '' ? null : Number(s.manqueBonus);
  const manqueValide = manqueSaisi !== null && Number.isInteger(manqueSaisi) && manqueSaisi >= 1;

  let erreur: string | null = null;
  if (ramene === null) erreur = 'Tapez le nombre de sachets ramenés (0 si aucun).';
  else if (bonusRamene === null) erreur = 'Tapez le bonus ramené (0 si aucun).';
  else if (s.bonus !== 'correct' && s.bonus !== 'manque')
    erreur = 'Indiquez « Bonus correct », ou le nombre de sachets qui manquent sur le bonus.';
  else if (s.bonus === 'manque' && !manqueValide)
    erreur = 'Tapez combien de sachets manquent sur le bonus (1 ou plus).';

  const r = ramene ?? 0;
  const br = bonusRamene ?? 0;
  const manqueSachets = ramene === null ? 0 : Math.max(attendu.doit_ramener - r, 0);
  const surplus = Math.max(r - attendu.doit_ramener, 0) + Math.max(br - attendu.bonus, 0);
  const manqueBonus = s.bonus === 'manque' && manqueValide ? Number(manqueSaisi) : 0;
  return {
    complet: erreur === null,
    erreur,
    manqueSachets,
    manqueBonus,
    dette: manqueSachets + manqueBonus,
    surplus,
    anomalie: surplus > 0,
  };
}

// Retour d'un jour précédent : « hier » ou « du 24/11 » ; null si c'est aujourd'hui
export function retardRetour(date: string, aujourdhui: string): string | null {
  const d = String(date).slice(0, 10);
  if (!d || d >= aujourdhui) return null;
  const veille = new Date(`${aujourdhui}T12:00:00Z`);
  veille.setUTCDate(veille.getUTCDate() - 1);
  if (d === veille.toISOString().slice(0, 10)) return 'hier';
  return `du ${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

// Bon de revendeur scanné mais absent des « À charger » du jour : pourquoi
export function raisonPasACharger(bon: Pick<Bon, 'statut' | 'est_revendeur'>): string {
  if (!bon.est_revendeur) return 'Ce bon n’est pas un bon de revendeur.';
  if (bon.statut === 'annule') return 'Ce bon de revendeur est annulé.';
  if (bon.statut === 'cloture') return 'Journée terminée : ce bon est clôturé (retour du soir fait).';
  if (bon.statut === 'solde' || bon.statut === 'partiel') return 'Ce chargement a déjà été fait.';
  return 'Ce chargement n’est pas à faire aujourd’hui : la demande n’a pas encore été validée par le gestionnaire ou l’admin.';
}

// ── Stock : production, pertes, inventaire (fonctionnalité 7) ────────────────

// Même liste que la page web des pertes (server/controllers/perteController.js)
export const MOTIFS_PERTE = [
  'Sachets percés / éclatés',
  'Mauvaise soudure',
  'Eau trouble / non conforme',
  'Casse au chargement ou au transport',
  'Autre',
];

// Motif d'une perte : « Autre » demande une précision (décision du 2026-11-26) ; null si incomplet
export const motifPerte = (choix: string, precision: string): string | null => motifRetour(choix, precision);

// Quantité produite ou perdue : entier ≥ 1, sans maximum
export function erreurNombre(valeur: unknown): string | null {
  const texte = String(valeur ?? '').trim();
  const n = Number(texte);
  return !texte || !Number.isInteger(n) || n <= 0 ? 'Tapez un nombre entier de sachets.' : null;
}

// Nombre compté à l'inventaire : entier ≥ 0
export function erreurComptage(valeur: unknown): string | null {
  return entierOuNul(valeur) === null ? 'Tapez le nombre de sachets comptés (0 si aucun).' : null;
}

// Jour local AAAA-MM-JJ (le téléphone est à l'heure du Niger, comme le serveur)
export function jourLocal(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// Date de production : aujourd'hui, ou hier (travail de nuit) ; plus ancien → sur le web
export function dateProduction(choix: 'aujourdhui' | 'hier', maintenant = new Date()): string {
  const d = new Date(maintenant);
  if (choix === 'hier') d.setDate(d.getDate() - 1);
  return jourLocal(d);
}

// Écart d'inventaire : « +1 200 », « -30 », « 0 »
export const ecartTexte = (e: number): string => (e > 0 ? `+${formaterNombre(e)}` : formaterNombre(e));

// ── Tournées (Étape 3, fonctionnalité 6) ─────────────────────────────────────

// Bonus clients F5 (2026-12-17) : une ligne de COMMANDE (tout_ou_rien) part en entier, bonus compris (a_charger),
// ou pas du tout, et revient en entier ou pas du tout. Les réservations gardent la saisie libre. Un ancien serveur
// n'envoie pas tout_ou_rien : l'application garde alors l'ancien fonctionnement.
type LigneCharge = {
  id: number;
  prevu: number;
  reste: number;
  client: string;
  bonus?: number;
  a_charger?: number;
  tout_ou_rien?: boolean;
};
type LigneRetour = { id: number; charge: number | null; client: string; tout_ou_rien?: boolean };
type Partielle = Pick<LigneCharge, 'prevu' | 'reste' | 'a_charger' | 'tout_ou_rien'>;

// Sachets d'une ligne entière : prévu + bonus
export const totalLigne = (l: Pick<LigneCharge, 'prevu' | 'a_charger'>): number => l.a_charger ?? l.prevu;

// Ligne de commande retirée en partie à l'usine après l'impression : elle ne peut plus partir entière
export const ligneBloquee = (l: Partielle): boolean => !!l.tout_ou_rien && l.reste < totalLigne(l);

// Départ : par défaut tout le prévu, au plus ce qui reste sur le bon (client passé à l'usine entre-temps) ;
// commande : la ligne entière, ou 0 si elle ne peut plus partir entière
export const chargeParDefaut = (l: Partielle): number => {
  if (l.tout_ou_rien) return ligneBloquee(l) ? 0 : totalLigne(l);
  return Math.min(l.prevu, l.reste);
};
export const retireEnPartie = (l: Partielle): boolean => l.reste < (l.tout_ou_rien ? totalLigne(l) : l.prevu);

// Départ : chaque ligne entre 0 et le reste (commande : 0 ou la ligne entière), au moins un sachet ; message ou null
export function erreurChargement(lignes: LigneCharge[], quantites: Record<number, unknown>): string | null {
  let total = 0;
  for (const l of lignes) {
    const q = entierOuNul(quantites[l.id]);
    if (q === null) return `${l.client} : tapez un nombre entier de sachets (0 si rien).`;
    if (l.tout_ou_rien && q !== 0) {
      if (ligneBloquee(l)) {
        return `${l.client} : il ne reste que ${l.reste} sachet(s) sur ce bon (retiré en partie à l'usine) : ne chargez pas cette commande.`;
      }
      if (q !== totalLigne(l)) return `${l.client} : chargez toute la commande (${totalLigne(l)} sachets) ou rien.`;
    }
    if (q > l.reste) return `${l.client} : il ne reste que ${l.reste} sachet(s) à livrer.`;
    total += q;
  }
  return total > 0 ? null : 'Rien à charger : toutes les lignes sont à 0.';
}

export interface CalculRetourTournee {
  complet: boolean;
  erreur: string | null;
  ramene: number;
  livre: number;
  livreParLigne: Record<number, number | null>; // null tant que la ligne n'est pas remplie
}

// Retour : on tape ce qui REVIENT (compté à l'usine) ; livré = chargé − revenu, calculé en direct.
// Chaque ligne chargée doit être remplie (0 si tout est livré) ; une ligne non chargée compte 0.
export function calculRetourTournee(lignes: LigneRetour[], revenus: Record<number, unknown>): CalculRetourTournee {
  let erreur: string | null = null;
  let ramene = 0;
  let livre = 0;
  const livreParLigne: Record<number, number | null> = {};
  for (const l of lignes) {
    const charge = l.charge || 0;
    if (charge === 0) {
      livreParLigne[l.id] = 0;
      continue;
    }
    const r = entierOuNul(revenus[l.id]);
    if (r === null) {
      livreParLigne[l.id] = null;
      erreur = erreur || `${l.client} : tapez ce qui revient (0 si tout est livré).`;
      continue;
    }
    if (r > charge) {
      livreParLigne[l.id] = null;
      erreur = erreur || `${l.client} : ${r} revenu(s) pour ${charge} chargé(s).`;
      continue;
    }
    if (l.tout_ou_rien && r !== 0 && r !== charge) {
      livreParLigne[l.id] = null;
      erreur = erreur || `${l.client} : pas de retour partiel pour une commande (tout livré ou tout revenu).`;
      continue;
    }
    livreParLigne[l.id] = charge - r;
    ramene += r;
    livre += charge - r;
  }
  return { complet: erreur === null, erreur, ramene, livre, livreParLigne };
}
