import { ref } from 'vue';

/** A page-specific browser tab title (e.g. the edition's name) that wins over the route's generic one. */
export const pageTitle = ref<string | null>(null);
