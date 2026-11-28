// Lecteur de QR : ML Kit avec MODÈLE INTÉGRÉ (lecture sans Internet dès l'installation, décision du 2026-11-26).
// La caméra s'affiche DERRIÈRE l'application : pendant la lecture, la classe « lecteur-actif » sur <body> cache
// tout sauf le cadre de visée (voir theme/variables.css). Vibration à la lecture, lampe à la demande.
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { BarcodeFormat, BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';

import { codeDepuisQR } from './code';

export const CLASSE_ACTIF = 'lecteur-actif';

// Vrai sur un téléphone (Android) ; dans le navigateur, seule la saisie manuelle est possible
export const cameraDisponible = (): boolean => Capacitor.isNativePlatform();

export class ErreurLecteur extends Error {}

async function autoriserCamera(): Promise<void> {
  let { camera } = await BarcodeScanner.checkPermissions();
  if (camera !== 'granted' && camera !== 'limited') ({ camera } = await BarcodeScanner.requestPermissions());
  if (camera !== 'granted' && camera !== 'limited') {
    throw new ErreurLecteur(
      'Accès à la caméra refusé : autorisez-le dans les réglages du téléphone, ou tapez le numéro.',
    );
  }
}

let enCours = false;

// Ouvre la caméra ; appelle surCode(numéro) au premier QR de bon BAMTI, surAutre(contenu) pour un QR étranger.
export async function demarrerLecture(
  surCode: (code: string) => void,
  surAutre: (contenu: string) => void,
): Promise<void> {
  if (!cameraDisponible()) throw new ErreurLecteur('Caméra indisponible ici : tapez le numéro du bon.');
  if (enCours) return;
  await autoriserCamera();
  enCours = true;
  document.body.classList.add(CLASSE_ACTIF);
  let dejaLu = false;
  await BarcodeScanner.addListener('barcodesScanned', async (evenement) => {
    if (dejaLu) return;
    const contenu = evenement.barcodes[0]?.rawValue || '';
    const code = codeDepuisQR(contenu);
    if (!code) {
      surAutre(contenu);
      return;
    }
    dejaLu = true;
    await Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
    await arreterLecture();
    surCode(code);
  });
  try {
    await BarcodeScanner.startScan({ formats: [BarcodeFormat.QrCode] });
  } catch (e) {
    await arreterLecture();
    throw new ErreurLecteur(`La caméra n’a pas pu s’ouvrir : ${(e as Error)?.message || 'erreur inconnue'}.`);
  }
}

export async function arreterLecture(): Promise<void> {
  document.body.classList.remove(CLASSE_ACTIF);
  if (!enCours) return;
  enCours = false;
  await BarcodeScanner.removeAllListeners().catch(() => undefined);
  await BarcodeScanner.disableTorch().catch(() => undefined);
  await BarcodeScanner.stopScan().catch(() => undefined);
}

export async function lampeDisponible(): Promise<boolean> {
  if (!cameraDisponible()) return false;
  return (await BarcodeScanner.isTorchAvailable().catch(() => ({ available: false }))).available;
}

export async function basculerLampe(): Promise<boolean> {
  await BarcodeScanner.toggleTorch();
  return (await BarcodeScanner.isTorchEnabled()).enabled;
}
