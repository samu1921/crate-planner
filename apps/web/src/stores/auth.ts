import type { Locale, Role } from '@crate-planner/domain';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { setLocale } from '../i18n.js';
import { api } from '../lib/api.js';
import { isLocale } from '../lib/locale.js';

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
  locale: Locale;
  club: { id: string; shortName: string };
}

const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export const useAuthStore = defineStore('auth', () => {
  const user = ref<SessionUser | null>(null);
  /** Whether the session has been checked once since page load */
  const checked = ref(false);
  const isAdmin = computed(() => user.value?.role === 'admin');

  /** True when the signed-in user has at least this role (admin > editor > viewer) */
  const can = (role: Role) => (user.value ? RANK[user.value.role] >= RANK[role] : false);

  function adopt(value: SessionUser | null) {
    user.value = value;
    // A signed-in user's own language wins over what this browser remembered
    if (value && isLocale(value.locale)) setLocale(value.locale);
  }

  async function check() {
    try {
      adopt((await api<{ user: SessionUser | null }>('GET', '/api/auth/me')).user);
    } finally {
      checked.value = true;
    }
    return user.value;
  }

  async function login(username: string, password: string) {
    adopt((await api<{ user: SessionUser }>('POST', '/api/auth/login', { username, password })).user);
    checked.value = true;
  }

  async function logout() {
    await api('POST', '/api/auth/logout');
    user.value = null;
  }

  /** Language switch: applies at once, and is saved to the account when signed in */
  async function changeLocale(locale: Locale) {
    setLocale(locale);
    if (user.value) adopt((await api<{ user: SessionUser }>('PATCH', '/api/auth/me', { locale })).user);
  }

  return { user, checked, isAdmin, can, check, login, logout, changeLocale };
});
