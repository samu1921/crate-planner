<script setup lang="ts">
import { LOCALES, type Locale } from '@crate-planner/domain';
import { ChevronDown, CircleUser, Languages, LayoutDashboard, LogIn, LogOut, Moon, Sun, SunMoon, UserCog } from '@lucide/vue';
import { onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import AppLogo from './components/AppLogo.vue';
import { errorText } from './lib/api.js';
import { nextThemePreference, setThemePreference, THEME_PREFERENCES, themePreference } from './lib/theme.js';
import { useAuthStore } from './stores/auth.js';

const { t, te, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const version = `v${__APP_VERSION__}`;

// Browser tab: "Overview – crate-planner"
watchEffect(() => {
  document.title = route.meta.title ? `${t(route.meta.title)} – ${t('common.appName')}` : t('common.appName');
});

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

const switchError = ref('');
async function onLocaleChange(event: Event) {
  switchError.value = '';
  try {
    await auth.changeLocale((event.target as HTMLSelectElement).value as Locale);
  } catch (error) {
    // The page already switched; only saving it to the account failed
    switchError.value = errorText(t, te, error);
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
  <header class="app-header">
    <RouterLink to="/" class="brand" :aria-label="t('common.appName')">
      <AppLogo />
      <span>{{ t('common.appName') }}</span>
    </RouterLink>
    <nav v-if="auth.user" class="app-nav" :aria-label="t('nav.label')">
      <RouterLink :to="{ name: 'dashboard' }" active-class="active" :title="t('nav.dashboard')">
        <LayoutDashboard aria-hidden="true" /><span class="nav-label">{{ t('nav.dashboard') }}</span>
      </RouterLink>
      <RouterLink v-if="auth.isAdmin" :to="{ name: 'users' }" active-class="active" :title="t('nav.users')">
        <UserCog aria-hidden="true" /><span class="nav-label">{{ t('nav.users') }}</span>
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
  <main class="app-main">
    <p v-if="switchError" class="warning-text" role="alert">{{ switchError }}</p>
    <RouterView />
  </main>
  <footer class="app-footer">
    <span>{{ t('common.appName') }} {{ version }}</span>
  </footer>
</template>
