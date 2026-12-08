import { onMounted, ref, shallowRef, type Ref, type ShallowRef } from 'vue';

export interface AsyncState<T, A extends unknown[]> {
  data: ShallowRef<T | undefined>;
  /** The error of the last run (any thrown value; show it with `errorMessage`) */
  error: Ref<unknown>;
  loading: Ref<boolean>;
  /** True once a run has finished successfully: distinguishes "empty" from "not loaded yet" */
  loaded: Ref<boolean>;
  /** Runs the function; resolves to the data, or undefined when it failed or a newer run replaced this one */
  run: (...args: A) => Promise<T | undefined>;
  /** Runs again with the arguments of the last run */
  retry: () => Promise<T | undefined>;
}

/**
 * Loading state around an async function: `loading`, `error`, `data` and `retry`. Only the latest run counts, so a
 * slow earlier response never overwrites a newer one. With `immediate` (default for functions without arguments)
 * it runs on mount. `data` keeps its previous value while reloading and after a failure.
 */
export function useAsync<T, A extends unknown[] = []>(fn: (...args: A) => Promise<T>, options: { immediate?: boolean } = {}): AsyncState<T, A> {
  const data = shallowRef<T>();
  const error = ref<unknown>(null);
  const loading = ref(false);
  const loaded = ref(false);
  let lastArgs: A | undefined;
  let runId = 0;

  async function run(...args: A): Promise<T | undefined> {
    lastArgs = args;
    const id = ++runId;
    loading.value = true;
    error.value = null;
    try {
      const result = await fn(...args);
      if (id !== runId) return undefined;
      data.value = result;
      loaded.value = true;
      return result;
    } catch (e) {
      if (id === runId) error.value = e;
      return undefined;
    } finally {
      if (id === runId) loading.value = false;
    }
  }

  const retry = () => run(...(lastArgs ?? ([] as unknown as A)));

  if (options.immediate ?? fn.length === 0) onMounted(() => void run(...([] as unknown as A)));

  return { data, error, loading, loaded, run, retry };
}
