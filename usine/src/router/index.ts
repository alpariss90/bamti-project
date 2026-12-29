import { createRouter, createWebHistory } from '@ionic/vue-router';
import type { RouteRecordRaw } from 'vue-router';

import { ongletPermis } from '@/services/onglets';
import { aLeDroit, estConnecte, session } from '@/services/session';
import ConnexionPage from '@/views/ConnexionPage.vue';
import TabsPage from '@/views/TabsPage.vue';

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/onglets/accueil' },
  { path: '/connexion', component: ConnexionPage, meta: { public: true } },
  {
    path: '/onglets/',
    component: TabsPage,
    children: [
      { path: '', redirect: '/onglets/accueil' },
      { path: 'accueil', component: () => import('@/views/AccueilPage.vue'), meta: { onglet: 'accueil' } },
      { path: 'scanner', component: () => import('@/views/ScannerPage.vue'), meta: { onglet: 'scanner' } },
      { path: 'scanner/bon/:code', component: () => import('@/views/BonPage.vue'), meta: { onglet: 'scanner' } },
      { path: 'revendeurs', component: () => import('@/views/RevendeursPage.vue'), meta: { onglet: 'revendeurs' } },
      {
        path: 'revendeurs/charger/:code',
        component: () => import('@/views/ChargerRevendeurPage.vue'),
        meta: { onglet: 'revendeurs', droit: 'journees_revendeur.charger' },
      },
      {
        path: 'revendeurs/tournee/:code',
        component: () => import('@/views/TourneePage.vue'),
        meta: { onglet: 'revendeurs' },
      },
      {
        path: 'revendeurs/sortie/:code',
        component: () => import('@/views/SortiePage.vue'),
        meta: { onglet: 'revendeurs' },
      },
      {
        path: 'revendeurs/retour/:journee',
        component: () => import('@/views/RetourRevendeurPage.vue'),
        meta: { onglet: 'revendeurs', droit: 'journees_revendeur.retour' },
      },
      { path: 'stock', component: () => import('@/views/StockPage.vue'), meta: { onglet: 'stock' } },
      {
        path: 'stock/production',
        component: () => import('@/views/ProductionPage.vue'),
        meta: { onglet: 'stock', droit: 'stock_sachet.produire' },
      },
      {
        path: 'stock/pertes',
        component: () => import('@/views/PertesPage.vue'),
        meta: { onglet: 'stock', droit: 'stock.perte' },
      },
      {
        path: 'stock/inventaire',
        component: () => import('@/views/InventairePage.vue'),
        meta: { onglet: 'stock', droit: 'stock.inventaire' },
      },
      { path: 'moi', component: () => import('@/views/MoiPage.vue'), meta: { onglet: 'moi' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/onglets/accueil' },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

// Connexion obligatoire ; un onglet sans le droit renvoie à l'accueil ; un écran d'action sans le droit
// (ex. chargement pour le gestionnaire, en consultation) renvoie à la liste de l'onglet
router.beforeEach((to) => {
  const connecte = estConnecte();
  if (to.meta.public) return connecte ? '/onglets/accueil' : true;
  if (!connecte) return '/connexion';
  const onglet = to.meta.onglet as string | undefined;
  if (onglet && !ongletPermis(onglet, session.droits)) return '/onglets/accueil';
  const droit = to.meta.droit as string | undefined;
  if (droit && !aLeDroit(droit)) return `/onglets/${onglet || 'accueil'}`;
  return true;
});

export default router;
