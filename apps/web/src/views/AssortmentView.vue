<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import ArticlesPanel from '../components/assortment/ArticlesPanel.vue';
import CategoriesPanel from '../components/assortment/CategoriesPanel.vue';
import SuppliersPanel from '../components/assortment/SuppliersPanel.vue';
import VarietiesPanel from '../components/assortment/VarietiesPanel.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiTabs from '../components/ui/UiTabs.vue';
import { useAsync } from '../composables/useAsync.js';
import { ASSORTMENT_TABS, type AssortmentTab } from '../router.js';
import { useAssortmentStore } from '../stores/assortment.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const route = useRoute();
const store = useAssortmentStore();
const auth = useAuthStore();
const state = useAsync(() => store.ensure());

const active = computed<AssortmentTab>(() => (ASSORTMENT_TABS as readonly string[]).includes(String(route.params.tab)) ? (route.params.tab as AssortmentTab) : 'categories');
const counts: Record<AssortmentTab, () => number> = {
  categories: () => store.categories.length,
  varieties: () => store.varieties.length,
  articles: () => store.articles.length,
  suppliers: () => store.suppliers.length,
};
const tabs = computed(() =>
  ASSORTMENT_TABS.map((key) => ({ key, label: t(`assortment.tabs.${key}`), to: { name: 'assortment', params: { tab: key } }, ...(store.loaded && { count: counts[key]() }) })),
);
</script>

<template>
  <div class="page">
    <PageHeader :title="t('assortment.title')" :subtitle="t('assortment.subtitle')" />
    <UiAlert v-if="!auth.canEdit" variant="info">{{ t('assortment.readOnly') }}</UiAlert>
    <UiTabs :tabs="tabs" :label="t('assortment.tabs.label')" :model-value="active" />
    <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
      <div :id="`tab-panel-${active}`">
        <CategoriesPanel v-if="active === 'categories'" />
        <VarietiesPanel v-else-if="active === 'varieties'" />
        <ArticlesPanel v-else-if="active === 'articles'" />
        <SuppliersPanel v-else />
      </div>
    </UiLoadState>
  </div>
</template>
