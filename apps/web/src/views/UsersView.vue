<script setup lang="ts">
import { KeyRound, Pencil, Plus, Trash2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRemove } from '../components/assortment/remove.js';
import PasswordResetDialog from '../components/users/PasswordResetDialog.vue';
import UserDialog from '../components/users/UserDialog.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiIconButton from '../components/ui/UiIconButton.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiTable from '../components/ui/UiTable.vue';
import { useAsync } from '../composables/useAsync.js';
import { useFormat } from '../composables/useFormat.js';
import * as usersApi from '../lib/api/users.js';
import type { UserAccount } from '../lib/api/types.js';
import { useAuthStore } from '../stores/auth.js';
import { useClubStore } from '../stores/club.js';

const { t } = useI18n();
const { instantDate } = useFormat();
const auth = useAuthStore();
const club = useClubStore();
const remove = useRemove();
const state = useAsync(async () => {
  const [list] = await Promise.all([usersApi.listUsers(), club.ensure().catch(() => null)]);
  return list.users;
});

const rows = computed(() => [...(state.data.value ?? [])].sort((a, b) => a.username.localeCompare(b.username)));
const columns = computed(() => [
  { key: 'username', label: t('users.username'), rowHeader: true },
  { key: 'role', label: t('users.role') },
  { key: 'locale', label: t('users.locale') },
  { key: 'createdAt', label: t('users.createdAt') },
  { key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const },
]);
const isSelf = (user: UserAccount) => user.id === auth.user?.id;

const dialogOpen = ref(false);
const editing = ref<UserAccount | null>(null);
const resetOpen = ref(false);
const resetting = ref<UserAccount | null>(null);
function openDialog(user: UserAccount | null) {
  editing.value = user;
  dialogOpen.value = true;
}
function openReset(user: UserAccount) {
  resetting.value = user;
  resetOpen.value = true;
}

async function removeUser(user: UserAccount) {
  const done = await remove({
    title: t('users.deleteTitle', { name: user.username }),
    message: t('users.deleteMessage'),
    success: { key: 'users.deleted', params: { name: user.username } },
    action: () => usersApi.deleteUser(user.id),
  });
  // Also after a failure: another admin may have changed the list meanwhile
  await state.run();
  return done;
}
</script>

<template>
  <div class="page">
    <PageHeader :title="t('users.title')" :subtitle="t('users.subtitle')">
      <template #actions>
        <UiButton @click="openDialog(null)"><template #icon><Plus aria-hidden="true" /></template>{{ t('users.add') }}</UiButton>
      </template>
    </PageHeader>
    <UiAlert variant="info">{{ t('users.rolesHint') }}</UiAlert>
    <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
      <UiTable :columns="columns" :rows="rows" row-key="id" :caption="t('users.caption')">
        <template #cell-username="{ row }">
          {{ row.username }}
          <UiBadge v-if="isSelf(row)" tone="accent">{{ t('common.you') }}</UiBadge>
        </template>
        <template #cell-role="{ row }">{{ t(`enums.role.${row.role}`) }}</template>
        <template #cell-locale="{ row }">{{ t(`enums.locale.${row.locale}`) }}</template>
        <template #cell-createdAt="{ row }">{{ instantDate(row.createdAt) }}</template>
        <template #cell-actions="{ row }">
          <div class="cluster end">
            <UiIconButton :label="t('users.editLabel', { name: row.username })" @click="openDialog(row)"><Pencil aria-hidden="true" /></UiIconButton>
            <UiIconButton :label="t('users.resetLabel', { name: row.username })" @click="openReset(row)"><KeyRound aria-hidden="true" /></UiIconButton>
            <UiIconButton v-if="!isSelf(row)" variant="danger" :label="t('users.deleteLabel', { name: row.username })" @click="removeUser(row)"><Trash2 aria-hidden="true" /></UiIconButton>
          </div>
        </template>
      </UiTable>
    </UiLoadState>
    <UserDialog v-model:open="dialogOpen" :user="editing" :default-locale="club.club?.defaultLocale ?? 'de'" @saved="state.run()" />
    <PasswordResetDialog v-model:open="resetOpen" :user="resetting" />
  </div>
</template>
