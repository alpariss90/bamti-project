import type { CapacitorConfig } from '@capacitor/cli';

// Application « BAMTI Usine » (Étape 2) : retraits, chargements des revendeurs, production, pertes, inventaire.
// APK de production (npm run apk, BAMTI_PRODUCTION=1) : le serveur est en https, le http simple est refusé
// (mots de passe et jetons toujours chiffrés). Les essais sur un PC local (http) gardent le http autorisé.
// Le schéma interne (androidScheme) ne change jamais : sinon les données gardées sur la tablette seraient perdues.
const production = process.env.BAMTI_PRODUCTION === '1';

const config: CapacitorConfig = {
  appId: 'com.bamti.usine',
  appName: 'BAMTI Usine',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    // Comme l'application revendeur : permet d'appeler un serveur local en http pendant les essais
    ...(production ? {} : { cleartext: true }),
  },
  plugins: {
    // Écran de démarrage : logo BAMTI sur fond blanc (mêmes images que l'application revendeur)
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#ffffff',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
  },
};

export default config;
