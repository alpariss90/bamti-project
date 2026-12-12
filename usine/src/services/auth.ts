// Connexion (en ligne), changement du mot de passe (en ligne), déconnexion.
import { synchroniser } from './envoiAuto';
import { memoriserJeton, oublierJetonSiInutile } from './file';
import { controleHorloge } from './horloge';
import { apiRequest, type HeureServeur } from './http';
import { appliquerEtat, type EtatService } from './service';
import { fermerSession, ouvrirSession, session, type Utilisateur } from './session';

interface ReponseConnexion extends HeureServeur {
  success: boolean;
  token: string;
  user: Utilisateur;
  droits: string[];
  service?: EtatService; // services de l'usine (2026-12-12)
}

export async function connecter(login: string, motDePasse: string): Promise<void> {
  if (!login.trim() || !motDePasse) throw new Error('Tapez votre login et votre mot de passe.');
  const r = await apiRequest<ReponseConnexion>('/api/scan/auth/login', {
    method: 'POST',
    body: { login: login.trim(), password: motDePasse },
  });
  // Date, heure ou fuseau de la tablette faux : la session ne s'ouvre pas (décision du 2026-11-26)
  const horlogeFausse = controleHorloge(r.heure_serveur, r.fuseau_minutes);
  if (horlogeFausse) throw new Error(horlogeFausse);
  ouvrirSession(r.token, r.user, r.droits || []);
  // État de son service (écran « Service non ouvert » si besoin) ; ancien serveur : pas de service
  appliquerEtat(r.service);
  // Gardé pour envoyer ses opérations en attente, même après une déconnexion (fonctionnalité 8)
  memoriserJeton(r.user.id, r.token, session.expireLe, r.user.nom || r.user.login);
  synchroniser(); // ses opérations en attente partent tout de suite, et la copie des bons se met à jour
}

// En ligne obligatoire ; le nouveau mot de passe vaut aussi pour le web
export async function changerMotDePasse(actuel: string, nouveau: string, confirmation: string): Promise<string> {
  if (!actuel || !nouveau) throw new Error('Tapez le mot de passe actuel et le nouveau.');
  if (nouveau.length < 4) throw new Error('Le nouveau mot de passe doit contenir au moins 4 caractères.');
  if (nouveau !== confirmation) throw new Error('Les deux nouveaux mots de passe ne sont pas les mêmes.');
  const r = await apiRequest<{ message: string }>('/api/scan/auth/change-password', {
    method: 'POST',
    token: session.token,
    body: { current_password: actuel, new_password: nouveau },
  });
  return r.message;
}

// Toujours possible, même avec des opérations en attente : elles partiront au retour du réseau, au nom de la
// personne (son jeton n'est gardé que pour cet envoi). Plus rien en attente : son jeton est oublié.
export function deconnecter(): void {
  const id = session.user?.id;
  fermerSession();
  if (id !== undefined) oublierJetonSiInutile(id);
}
