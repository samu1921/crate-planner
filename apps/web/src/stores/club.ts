import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import * as clubApi from '../lib/api/club.js';
import type { Club, ClubUpdate } from '../lib/api/types.js';

/** The club's settings (name, time zone, logo …), loaded once and kept current after edits. */
export const useClubStore = defineStore('club', () => {
  const club = ref<Club | null>(null);
  const loading = ref(false);
  let pending: Promise<Club> | null = null;

  const timezone = computed(() => club.value?.timezone);
  const logoUrl = computed(() => (club.value?.logoAssetId ? clubApi.assetUrl(club.value.logoAssetId) : null));

  /** Loads on first use; concurrent callers share one request. Throws ApiError. */
  function ensure(): Promise<Club> {
    if (club.value) return Promise.resolve(club.value);
    return refresh();
  }

  function refresh(): Promise<Club> {
    pending ??= (async () => {
      loading.value = true;
      try {
        club.value = (await clubApi.getClub()).club;
        return club.value;
      } finally {
        loading.value = false;
        pending = null;
      }
    })();
    return pending;
  }

  async function update(patch: ClubUpdate) {
    club.value = (await clubApi.updateClub(patch)).club;
    return club.value;
  }
  async function uploadLogo(file: Blob) {
    club.value = (await clubApi.uploadLogo(file)).club;
  }
  async function removeLogo() {
    await clubApi.deleteLogo();
    if (club.value) club.value = { ...club.value, logoAssetId: null };
  }

  function reset() {
    club.value = null;
  }

  return { club, loading, timezone, logoUrl, ensure, refresh, update, uploadLogo, removeLogo, reset };
});
