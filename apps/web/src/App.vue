<script setup lang="ts">
import { LOCALES, type Locale } from '@crate-planner/domain';
import { Boxes, Building2, CalendarDays, ChevronDown, CircleUser, Languages, LayoutDashboard, LogIn, LogOut, Moon, Sun, SunMoon, UserCog } from '@lucide/vue';
import { computed, nextTick, onBeforeUnmount, onErrorCaptured, onMounted, ref, watch, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import AppLogo from './components/AppLogo.vue';
import UiAlert from './components/ui/UiAlert.vue';
import UiButton from './components/ui/UiButton.vue';
import UiConfirmDialog from './components/ui/UiConfirmDialog.vue';
import UiToastHost from './components/ui/UiToastHost.vue';
import { useNotify } from './composables/useNotify.js';
import { setUnauthorizedHandler } from './lib/http.js';
import { nextThemePreference, setThemePreference, THEME_PREFERENCES, themePreference } from './lib/theme.js';
import { pageTitle } from './lib/title.js';
import { useAuthStore } from './stores/auth.js';
import { useAssortmentStore } from './stores/assortment.js';
import { useClubStore } from './stores/club.js';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const club = useClubStore();
const assortment = useAssortmentStore();
const notify = useNotify();
const version = `v${__APP_VERSION__}`;

// Browser tab: "Weihnachtsfeier 2026 – crate-planner", else "Overview – crate-planner"
watchEffect(() => {
  const title = pageTitle.value ?? (route.meta.title ? t(route.meta.title) : null);
  document.title = title ? `${title} – ${t('common.appName')}` : t('common.appName');
});

// --- Navigation ---
interface NavItem {
  name: string;
  label: string;
  icon: typeof LayoutDashboard;
  /** Route names that belong to this section (an edition page highlights "Overview") */
  sections: string[];
  role?: 'admin';
}
const navItems: NavItem[] = [
  { name: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard, sections: ['dashboard', 'edition', 'invoice'] },
  { name: 'events', label: 'nav.events', icon: CalendarDays, sections: ['events', 'event'] },
  { name: 'assortment', label: 'nav.assortment', icon: Boxes, sections: ['assortment'] },
  { name: 'users', label: 'nav.users', icon: UserCog, sections: ['users'], role: 'admin' },
  { name: 'club', label: 'nav.club', icon: Building2, sections: ['club'], role: 'admin' },
];
const visibleNav = computed(() => navItems.filter((item) => !item.role || auth.can(item.role)));
const isActive = (item: NavItem) => item.sections.includes(String(route.name));

// Club data every screen needs is loaded once after sign-in and dropped on sign-out
watch(
  () => auth.user?.id,
  (id) => {
    if (id) void club.ensure().catch(() => undefined);
    else {
      club.reset();
      assortment.reset();
    }
  },
  { immediate: true },
);

// --- Focus and scroll on page change: a screen reader announces the new page, the keyboard starts at its top ---
const main = ref<HTMLElement | null>(null);
async function focusMain() {
  await nextTick();
  const heading = main.value?.querySelector<HTMLElement>('h1');
  (heading ?? main.value)?.focus({ preventScroll: true });
}
watch(() => route.path, () => void focusMain());

// --- Errors that leave nothing to show: a chunk that failed to load (new release, flaky network) or a crashed view ---
const fatal = ref<'chunk' | 'render' | null>(null);
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;
router.onError((error) => {
  if (CHUNK_ERROR.test(String((error as Error)?.message ?? error))) fatal.value = 'chunk';
  else throw error;
});
router.afterEach((_to, _from, failure) => {
  if (!failure) fatal.value = null;
});
onErrorCaptured((error, _instance, info) => {
  console.error(error);
  // A failed click or submit is a message, not the end of the page; only a view that cannot render is
  if (info.includes('handler') || info.includes('watcher')) notify.error(error);
  else fatal.value = 'render';
  return false;
});
const reload = () => window.location.reload();

// A session that ended while the page was open: back to the login page, returning here afterwards
setUnauthorizedHandler(() => {
  if (route.name === 'login' || !auth.user) return;
  auth.expire();
  void router.replace({ name: 'login', query: { redirect: route.fullPath } });
});
onBeforeUnmount(() => setUnauthorizedHandler(undefined));

// --- User menu: account, appearance, language, sign-out ---
const menu = ref<HTMLDetailsElement | null>(null);
const closeMenu = () => menu.value?.removeAttribute('open');
watch(() => route.fullPath, closeMenu);
function onPointerDown(event: PointerEvent) {
  if (menu.value?.open && !menu.value.contains(event.target as Node)) closeMenu();
}
function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menu.value?.open) {
    closeMenu();
    menu.value.querySelector('summary')?.focus();
  }
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onKeyDown);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown);
  document.removeEventListener('keydown', onKeyDown);
});

async function onLocaleChange(event: Event) {
  try {
    await auth.changeLocale((event.target as HTMLSelectElement).value as Locale);
  } catch (error) {
    // The page already switched; only saving it to the account failed
    notify.error(error);
  }
}

async function logout() {
  await auth.logout();
  await router.push({ name: 'login' });
}

const themeIcons = { system: SunMoon, light: Sun, dark: Moon };
const cycleTheme = () => setThemePreference(nextThemePreference(themePreference.value));
</script>

<template>
  <a class="skip-link" href="#main" @click.prevent="main?.focus()">{{ t('common.skipToContent') }}</a>
  <header class="app-header">
    <RouterLink to="/" class="brand" :aria-label="t('common.appName')">
      <img v-if="club.logoUrl" :src="club.logoUrl" class="brand-logo" alt="" />
      <AppLogo v-else />
      <span>{{ t('common.appName') }}</span>
    </RouterLink>
    <span v-if="auth.user" class="brand-club">{{ auth.user.club.shortName }}</span>
    <nav v-if="auth.user" class="app-nav" :aria-label="t('nav.label')">
      <RouterLink v-for="item in visibleNav" :key="item.name" :to="{ name: item.name }" :class="{ active: isActive(item) }" :aria-current="isActive(item) ? 'page' : undefined">
        <component :is="item.icon" aria-hidden="true" /><span class="nav-label">{{ t(item.label) }}</span>
      </RouterLink>
    </nav>
    <div class="header-tools">
      <details v-if="auth.user" ref="menu" class="user-menu">
        <summary class="link-button" :title="t('nav.account')">
          <CircleUser aria-hidden="true" /><span class="nav-label">{{ auth.user.username }}</span>
          <ChevronDown class="chevron" aria-hidden="true" />
        </summary>
        <div class="user-menu-panel">
          <p class="user-menu-name">{{ auth.user.username }} · {{ auth.user.club.shortName }}</p>
          <RouterLink :to="{ name: 'account' }" class="user-menu-item"><CircleUser aria-hidden="true" />{{ t('nav.account') }}</RouterLink>
          <div class="user-menu-group" role="group" :aria-label="t('common.theme.label')">
            <span class="user-menu-label">{{ t('common.theme.label') }}</span>
            <div class="segmented">
              <button v-for="mode in THEME_PREFERENCES" :key="mode" type="button" :aria-pressed="themePreference === mode" @click="setThemePreference(mode)">
                <component :is="themeIcons[mode]" aria-hidden="true" />{{ t(`common.theme.${mode}`) }}
              </button>
            </div>
          </div>
          <label class="user-menu-group">
            <span class="user-menu-label">{{ t('common.language.label') }}</span>
            <select :value="locale" @change="onLocaleChange">
              <option v-for="code in LOCALES" :key="code" :value="code">{{ t(`enums.locale.${code}`) }}</option>
            </select>
          </label>
          <button type="button" class="user-menu-item" @click="logout"><LogOut aria-hidden="true" />{{ t('nav.logout') }}</button>
        </div>
      </details>
      <template v-else>
        <RouterLink v-if="route.name !== 'login'" :to="{ name: 'login' }" class="link-button">
          <LogIn aria-hidden="true" /><span>{{ t('nav.login') }}</span>
        </RouterLink>
        <button
          type="button"
          class="link-button"
          :title="t('common.theme.current', { mode: t(`common.theme.${themePreference}`) })"
          :aria-label="t('common.theme.current', { mode: t(`common.theme.${themePreference}`) })"
          @click="cycleTheme"
        >
          <component :is="themeIcons[themePreference]" aria-hidden="true" />
        </button>
        <label class="locale" :title="t('common.language.label')">
          <Languages aria-hidden="true" />
          <span class="visually-hidden">{{ t('common.language.label') }}</span>
          <select :value="locale" @change="onLocaleChange">
            <option v-for="code in LOCALES" :key="code" :value="code">{{ t(`enums.locale.${code}`) }}</option>
          </select>
        </label>
      </template>
    </div>
  </header>
  <main id="main" ref="main" class="app-main" tabindex="-1">
    <UiAlert v-if="fatal" variant="error" :title="t(fatal === 'chunk' ? 'common.chunkError.title' : 'common.appError.title')">
      {{ t(fatal === 'chunk' ? 'common.chunkError.message' : 'common.appError.message') }}
      <template #actions><UiButton @click="reload">{{ t('common.reload') }}</UiButton></template>
    </UiAlert>
    <RouterView v-else />
  </main>
  <footer class="app-footer">
    <span>{{ t('common.appName') }} {{ version }}</span>
  </footer>
  <UiConfirmDialog />
  <UiToastHost />
</template>
