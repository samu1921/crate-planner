import type { Role } from '@crate-planner/domain';
import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth.js';

declare module 'vue-router' {
  interface RouteMeta {
    /** Only for signed-in users (optionally with at least this role) */
    auth?: true | Role;
    /** i18n key of the page name in the browser tab */
    title?: string;
  }
}

/** A factory so tests get a router (and guard context) of their own */
export function createAppRouter() {
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { title: 'nav.login' } },
      { path: '/', name: 'dashboard', component: () => import('./views/DashboardView.vue'), meta: { title: 'nav.dashboard', auth: true } },
      { path: '/account', name: 'account', component: () => import('./views/AccountView.vue'), meta: { title: 'nav.account', auth: true } },
      { path: '/users', name: 'users', component: () => import('./views/UsersView.vue'), meta: { title: 'nav.users', auth: 'admin' } },
      // The OAuth consent page for the Claude connector; the screen itself arrives with the connector (Phase 4)
      { path: '/connect/:requestId', name: 'connect', component: () => import('./views/ConnectView.vue'), meta: { title: 'connect.title', auth: true } },
      { path: '/:rest(.*)*', redirect: { name: 'dashboard' } },
    ],
  });

  router.beforeEach(async (to) => {
    const required = to.meta.auth;
    const auth = useAuthStore();
    if (!auth.checked) await auth.check().catch(() => null);
    if (to.name === 'login' && auth.user) return { name: 'dashboard' };
    if (!required) return true;
    if (!auth.user) return { name: 'login', query: { redirect: to.fullPath } };
    if (required !== true && !auth.can(required)) return { name: 'dashboard' };
    return true;
  });

  return router;
}

export const router = createAppRouter();
