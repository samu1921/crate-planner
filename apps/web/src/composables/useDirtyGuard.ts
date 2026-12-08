import { onBeforeUnmount, onMounted, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave } from 'vue-router';
import { useConfirm } from './useConfirm.js';

/**
 * Warns before unsaved changes are lost: a confirmation when leaving the page through the router, and the browser's
 * own prompt when closing or reloading the tab. Pass whether the form has unsaved changes.
 */
export function useDirtyGuard(isDirty: MaybeRefOrGetter<boolean>): void {
  const { t } = useI18n();
  const { confirm } = useConfirm();

  onBeforeRouteLeave(async () => {
    if (!toValue(isDirty)) return true;
    return confirm({ title: t('common.unsaved.title'), message: t('common.unsaved.message'), confirmLabel: t('common.unsaved.leave'), cancelLabel: t('common.unsaved.stay'), danger: true });
  });

  const warnOnUnload = (event: BeforeUnloadEvent) => {
    if (toValue(isDirty)) event.preventDefault();
  };
  onMounted(() => window.addEventListener('beforeunload', warnOnUnload));
  onBeforeUnmount(() => window.removeEventListener('beforeunload', warnOnUnload));
}
