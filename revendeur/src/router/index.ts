import { createRouter, createWebHistory } from '@ionic/vue-router';
import { RouteRecordRaw } from 'vue-router';
import { authStore } from '@/stores/auth';

const routes: Array<RouteRecordRaw> = [
  {
    path: '/',
    redirect: '/login'
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/LoginPage.vue'),
    meta: { public: true },
  },
  {
    path: '/home',
    name: 'home',
    component: () => import('../views/HomePage.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Clôture de la journée (et renvoi de la remise d'argent) — Étape 1 bis
    path: '/cloturer',
    name: 'cloturer',
    component: () => import('../views/ClotureJourneePage.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Commandes livrées par les revendeurs : commandes disponibles, mes commandes (prendre, renoncer, livrer)
    path: '/commandes',
    name: 'commandes',
    component: () => import('../views/CommandesPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/ventes',
    name: 'ventes',
    component: () => import('../views/VentesPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/ventes/:id/paiements',
    name: 'paiements',
    component: () => import('../views/PaiementsPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/clients',
    name: 'clients',
    component: () => import('../views/ClientsPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/recette/jour',
    name: 'recette-jour',
    component: () => import('../views/RecetteJourPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/recette/periode',
    name: 'recette-periode',
    component: () => import('../views/RecettePeriodePage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/mise-a-jour',
    name: 'mise-a-jour',
    component: () => import('../views/MiseAJourPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/changer-mot-de-passe',
    name: 'changer-mot-de-passe',
    component: () => import('../views/ChangerMotDePassePage.vue'),
    meta: { requiresAuth: true },
  },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes
});

router.beforeEach(async (to) => {
  await authStore.restoreSession();

  const requiresAuth = Boolean(to.meta.requiresAuth);
  const isPublic = Boolean(to.meta.public);

  if (requiresAuth && !authStore.state.isAuthenticated) {
    return '/login';
  }

  if (isPublic && authStore.state.isAuthenticated) {
    return '/home';
  }

  return true;
});

export default router;
