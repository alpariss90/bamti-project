import type { CapacitorConfig } from '@capacitor/cli';

// APK de production (npm run apk, BAMTI_PRODUCTION=1) : le serveur est en https, le http simple est refusé
// (mots de passe et jetons toujours chiffrés). Les essais sur un PC local (http) gardent le http autorisé.
// Le schéma interne (androidScheme) ne change jamais : sinon les données gardées sur le téléphone seraient perdues.
const production = process.env.BAMTI_PRODUCTION === '1';

const config: CapacitorConfig = {
  appId: 'com.bamti.revendeur',
  appName: 'BAM.TI REVENDEUR',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    // pour permettre a url non https de passer (essais sur un PC local seulement)
    ...(production ? {} : { cleartext: true })
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      backgroundColor: '#ffffff',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true
    }
  }
};

export default config;
