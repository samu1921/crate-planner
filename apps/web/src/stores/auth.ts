import type { Locale, Role } from '@crate-planner/domain';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { setLocale } from '../i18n.js';
import * as authApi from '../lib/api/auth.js';
import type { SessionUser } from '../lib/api/types.js';
import { isLocale } from '../lib/locale.js';

export type { SessionUser };

const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export const useAuthStore = defineStore('auth', () => {
  const user = ref<SessionUser | null>(null);
  /** Whether the session has been checked once since page load */
  const checked = ref(false);
  const isAdmin = computed(() => user.value?.role === 'admin');

  /** True when the signed-in user has at least this role (admin > editor > viewer) */
  const can = (role: Role) => (user.value ? RANK[user.value.role] >= RANK[role] : false);
  /** Editors and admins may change assortment, events, editions and invoices; viewers only read */
  const canEdit = computed(() => can('editor'));

  function adopt(value: SessionUser | null) {
    user.value = value;
    // A signed-in user's own language wins over what this browser remembered
    if (value && isLocale(value.locale)) setLocale(value.locale);
  }

  async function check() {
    try {
      adopt((await authApi.me()).user);
    } finally {
      checked.value = true;
    }
    return user.value;
  }

  async function login(username: string, password: string) {
    adopt((await authApi.login(username, password)).user);
    checked.value = true;
  }

  async function logout() {
    await authApi.logout();
    user.value = null;
  }

  /** The server ended the session (a 401 after the page was open): forget the user without calling the API */
  function expire() {
    user.value = null;
  }

  /** Language switch: applies at once, and is saved to the account when signed in */
  async function changeLocale(locale: Locale) {
    setLocale(locale);
    if (user.value) adopt((await authApi.updateMe(locale)).user);
  }

  return { user, checked, isAdmin, canEdit, can, check, login, logout, expire, changeLocale };
});
