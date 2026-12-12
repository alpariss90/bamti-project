// Envoi automatique des opérations gardées sur le téléphone, et mise à jour de la copie des bons ouverts
// (fonctionnalité 8), comme dans l'application revendeur : après une saisie (bons.ts, stock.ts), au retour du réseau,
// au retour au premier plan (TabsPage), toutes les 5 minutes, et à l'ouverture de l'application.
import { rafraichirBons } from './bonsLocaux';
import { envoyerFile } from './file';
import { sansReseau } from './http';
import { rafraichirService } from './service';

export const INTERVALLE_ENVOI_MS = 5 * 60 * 1000;

let minuterie: ReturnType<typeof setInterval> | null = null;

// Envoie ce qui attend, puis met à jour la copie des bons (après l'envoi : elle tient compte des opérations reçues)
export async function synchroniser(): Promise<void> {
  if (sansReseau()) return;
  await envoyerFile().catch(() => undefined);
  await rafraichirBons().catch(() => undefined);
  // État du service de la personne connectée (ouvert par le gestionnaire, fermeture confirmée…)
  await rafraichirService().catch(() => undefined);
}

const surRetourReseau = () => {
  synchroniser();
};

export function demarrerEnvoiAuto(): void {
  if (minuterie) return;
  window.addEventListener('online', surRetourReseau);
  minuterie = setInterval(() => synchroniser(), INTERVALLE_ENVOI_MS);
  synchroniser();
}

export function arreterEnvoiAuto(): void {
  window.removeEventListener('online', surRetourReseau);
  if (minuterie) clearInterval(minuterie);
  minuterie = null;
}
