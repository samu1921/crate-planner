import type { Role } from '@crate-planner/domain';
import { createRouter, createWebHistory, type RouterHistory } from 'vue-router';
import { useAuthStore } from './stores/auth.js';

declare module 'vue-router' {
  interface RouteMeta {
    /** Reachable without signing in (the login page) */
    public?: true;
    /** Minimum role; every other page needs a signed-in user of any role */
    role?: Role;
    /** i18n key of the page name in the browser tab (a page can refine it with `useTitle`) */
    title?: string;
  }
}

export const ASSORTMENT_TABS = ['categories', 'varieties', 'articles', 'suppliers'] as const;
export type AssortmentTab = (typeof ASSORTMENT_TABS)[number];

/** A factory so tests get a router (and guard context) of their own; they pass an in-memory history. */
export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({
    history,
    routes: [
      { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { title: 'nav.login', public: true } },
      { path: '/', name: 'dashboard', component: () => import('./views/DashboardView.vue'), meta: { title: 'nav.dashboard' } },
      { path: '/editions/:id', name: 'edition', component: () => import('./views/EditionView.vue'), meta: { title: 'nav.edition' } },
      { path: '/editions/:id/invoice', name: 'invoice', component: () => import('./views/InvoiceView.vue'), meta: { title: 'nav.invoice' } },
      { path: '/events', name: 'events', component: () => import('./views/EventsView.vue'), meta: { title: 'nav.events' } },
      { path: '/events/:id', name: 'event', component: () => import('./views/EventView.vue'), meta: { title: 'nav.event' } },
      { path: '/assortment/:tab?', name: 'assortment', component: () => import('./views/AssortmentView.vue'), meta: { title: 'nav.assortment' } },
      { path: '/users', name: 'users', component: () => import('./views/UsersView.vue'), meta: { title: 'nav.users', role: 'admin' } },
      { path: '/club', name: 'club', component: () => import('./views/ClubView.vue'), meta: { title: 'nav.club', role: 'admin' } },
      { path: '/account', name: 'account', component: () => import('./views/AccountView.vue'), meta: { title: 'nav.account' } },
      // The OAuth consent page for the Claude connector
      { path: '/connect/:requestId', name: 'connect', component: () => import('./views/ConnectView.vue'), meta: { title: 'connect.title' } },
      { path: '/:rest(.*)*', name: 'notFound', component: () => import('./views/NotFoundView.vue'), meta: { title: 'common.notFound.title' } },
    ],
    scrollBehavior(to, from, saved) {
      if (saved) return saved;
      // Switching a tab or filter (same path) keeps the scroll position
      return to.path === from.path ? false : { top: 0 };
    },
  });

  router.beforeEach(async (to) => {
    const auth = useAuthStore();
    if (!auth.checked) await auth.check().catch(() => null);
    if (to.name === 'login' && auth.user) return { name: 'dashboard' };
    if (to.meta.public) return true;
    if (!auth.user) return { name: 'login', query: { redirect: to.fullPath } };
    if (to.meta.role && !auth.can(to.meta.role)) return { name: 'dashboard' };
    // An unknown tab is a typo in the address bar, not a missing page (checked here: beforeEnter would not run on a tab switch)
    if (to.name === 'assortment' && to.params.tab && !(ASSORTMENT_TABS as readonly string[]).includes(String(to.params.tab))) return { name: 'assortment' };
    return true;
  });

  return router;
}

export const router = createAppRouter();
