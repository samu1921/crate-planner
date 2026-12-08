import { onBeforeUnmount, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { pageTitle } from '../lib/title.js';

/**
 * Sets the browser tab title for this page, e.g. "Weihnachtsfeier 2026". The shell appends the app name and falls
 * back to the route's title while this is undefined or when the page is left.
 */
export function useTitle(title: MaybeRefOrGetter<string | undefined>): void {
  watchEffect(() => {
    pageTitle.value = toValue(title) ?? null;
  });
  onBeforeUnmount(() => {
    pageTitle.value = null;
  });
}
