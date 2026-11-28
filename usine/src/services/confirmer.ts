// Fenêtre de confirmation (Annuler / bouton d'action) : true si la personne confirme
import { alertController } from '@ionic/vue';

export async function confirmer(titre: string, message: string, bouton: string): Promise<boolean> {
  const alerte = await alertController.create({
    header: titre,
    message,
    buttons: [
      { text: 'Annuler', role: 'cancel' },
      { text: bouton, role: 'confirm' },
    ],
  });
  await alerte.present();
  const { role } = await alerte.onDidDismiss();
  return role === 'confirm';
}
