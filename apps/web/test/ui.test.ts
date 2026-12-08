import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EditionStatusBadge from '../src/components/ui/EditionStatusBadge.vue';
import UiButton from '../src/components/ui/UiButton.vue';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import UiDialog from '../src/components/ui/UiDialog.vue';
import UiField from '../src/components/ui/UiField.vue';
import UiInput from '../src/components/ui/UiInput.vue';
import UiNumberStepper from '../src/components/ui/UiNumberStepper.vue';
import UiTable from '../src/components/ui/UiTable.vue';
import UiTabs from '../src/components/ui/UiTabs.vue';
import UiToastHost from '../src/components/ui/UiToastHost.vue';
import UiDateTimeInput from '../src/components/ui/UiDateTimeInput.vue';
import { useConfirm } from '../src/composables/useConfirm.js';
import { setLocale } from '../src/i18n.js';
import { ApiError } from '../src/lib/http.js';
import { useToastsStore } from '../src/stores/toasts.js';
import { RouterView } from 'vue-router';
import { stubApi } from './edition.fixtures.js';
import { mountWithApp } from './helpers.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('UiNumberStepper', () => {
  async function stepper(props: Record<string, unknown> = {}) {
    const { wrapper } = await mountWithApp(UiNumberStepper, { props: { modelValue: 3, ...props } });
    const values = () => wrapper.emitted('update:modelValue')?.map((e) => e[0]);
    return { wrapper, values };
  }

  it('steps with the buttons and keeps within min and max', async () => {
    const { wrapper, values } = await stepper({ min: 0, max: 4 });
    const [minus, plus] = wrapper.findAll('button');
    await plus!.trigger('click');
    expect(values()).toEqual([4]);
    await wrapper.setProps({ modelValue: 4 });
    expect(plus!.attributes('disabled')).toBeDefined();
    await wrapper.setProps({ modelValue: 0 });
    expect(minus!.attributes('disabled')).toBeDefined();
  });

  it('has labelled buttons in the current language', async () => {
    const { wrapper } = await stepper();
    expect(wrapper.findAll('button').map((b) => b.attributes('aria-label'))).toEqual(['Weniger', 'Mehr']);
  });

  it('steps with the arrow keys and accepts typed numbers', async () => {
    const { wrapper, values } = await stepper();
    const input = wrapper.find('input');
    await input.trigger('keydown', { key: 'ArrowUp' });
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.setValue('12');
    expect(values()).toEqual([4, 3, 12]);
  });

  it('clamps a value that is out of range when the field is left', async () => {
    const { wrapper, values } = await stepper({ modelValue: 99, max: 10 });
    await wrapper.find('input').trigger('blur');
    expect(values()).toEqual([10]);
  });
});

describe('UiDialog', () => {
  const Host = defineComponent({
    components: { UiDialog, UiButton },
    setup() {
      const open = ref(false);
      return { open };
    },
    template: `
      <button id="opener" @click="open = true">open</button>
      <UiDialog v-model:open="open" title="Titel">
        <input id="first" /><button id="last">ok</button>
      </UiDialog>`,
  });

  it('moves focus in, keeps Tab inside, closes on Escape and gives focus back', async () => {
    const { wrapper } = await mountWithApp(Host, { attach: true });
    const opener = document.getElementById('opener')!;
    opener.focus();
    await opener.click();
    await flushPromises();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.activeElement?.id).toBe('first');

    // Tab from the last focusable element wraps to the first one (the close button), Shift+Tab from there to the last
    document.getElementById('last')!.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(dialog.querySelector('.close'));
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement?.id).toBe('last');

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    wrapper.unmount();
  });

  it('does not close when it is not dismissable', async () => {
    const { wrapper } = await mountWithApp(UiDialog, { props: { open: true, title: 'x', dismissable: false }, attach: true });
    document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('update:open')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('useConfirm and UiConfirmDialog', () => {
  it('resolves true on confirm, false on cancel and false on Escape', async () => {
    const { wrapper } = await mountWithApp(UiConfirmDialog, { attach: true });
    const { confirm } = useConfirm();

    let answer = confirm({ title: 'Löschen?', message: 'Wirklich?', danger: true, confirmLabel: 'Ja, löschen' });
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Wirklich?');
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.foot button')];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Abbrechen', 'Ja, löschen']);
    buttons[1]!.click();
    expect(await answer).toBe(true);

    answer = confirm({ title: 'x' });
    await flushPromises();
    document.querySelectorAll<HTMLButtonElement>('.foot button')[0]!.click();
    expect(await answer).toBe(false);

    answer = confirm({ title: 'x' });
    await flushPromises();
    document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await answer).toBe(false);
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    wrapper.unmount();
  });
});

describe('UiTable', () => {
  const columns = [
    { key: 'name', label: 'Name', rowHeader: true },
    { key: 'packages', label: 'Kisten', align: 'end' as const },
    { key: 'actions', label: 'Aktionen', labelHidden: true },
  ];
  const rows = [
    { id: 'a', name: 'Pils', packages: 5 },
    { id: 'b', name: 'Cola', packages: 2 },
  ];

  it('renders headers, row headers and cells, with slots for custom cells', () => {
    const wrapper = mount(UiTable, {
      props: { columns, rows, rowKey: 'id', caption: 'Bestellung' },
      slots: { 'cell-actions': '<template #cell-actions="{ row }"><button>{{ row.name }} ändern</button></template>' },
    });
    expect(wrapper.find('caption').text()).toBe('Bestellung');
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['Name', 'Kisten', 'Aktionen']);
    expect(wrapper.findAll('tbody th[scope="row"]').map((th) => th.text())).toEqual(['Pils', 'Cola']);
    expect(wrapper.findAll('tbody tr')[0]!.findAll('td')[0]!.text()).toBe('5');
    expect(wrapper.find('tbody button').text()).toBe('Pils ändern');
  });

  it('labels every cell for the stacked card layout and marks the table as stacking by default', () => {
    const wrapper = mount(UiTable, { props: { columns, rows, rowKey: 'id', caption: 'c' } });
    expect(wrapper.classes()).toContain('ui-table--stack');
    const cells = wrapper.findAll('tbody tr')[0]!.findAll('th, td');
    expect(cells.map((c) => c.attributes('data-label'))).toEqual(['Name', 'Kisten', 'Aktionen']);
  });

  it('scrolls instead of stacking with stack="never"', () => {
    const wrapper = mount(UiTable, { props: { columns, rows, rowKey: 'id', caption: 'c', stack: 'never' } });
    expect(wrapper.classes()).not.toContain('ui-table--stack');
  });

  it('shows the empty slot only without rows', () => {
    const empty = mount(UiTable, { props: { columns, rows: [], rowKey: 'id', caption: 'c' }, slots: { empty: 'Nichts da' } });
    expect(empty.text()).toContain('Nichts da');
    const full = mount(UiTable, { props: { columns, rows, rowKey: 'id', caption: 'c' }, slots: { empty: 'Nichts da' } });
    expect(full.text()).not.toContain('Nichts da');
  });
});

describe('toasts', () => {
  it('shows a toast and removes it after its lifetime', async () => {
    vi.useFakeTimers();
    const { wrapper, pinia } = await mountWithApp(UiToastHost);
    const toasts = useToastsStore(pinia);
    toasts.success('club.saved');
    await nextTick();
    expect(wrapper.text()).toContain('Vereinseinstellungen gespeichert.');
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    vi.advanceTimersByTime(4001);
    await nextTick();
    expect(wrapper.text()).not.toContain('Vereinseinstellungen gespeichert.');
  });

  it('announces errors as alerts, keeps them longer and lets the user dismiss them', async () => {
    vi.useFakeTimers();
    const { wrapper, pinia } = await mountWithApp(UiToastHost);
    useToastsStore(pinia).error('errors.offline');
    await nextTick();
    expect(wrapper.find('[role="alert"]').text()).toContain('Keine Verbindung');
    vi.advanceTimersByTime(5000);
    await nextTick();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    await wrapper.find('button').trigger('click');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('translates again when the language changes, also for server errors and nested labels', async () => {
    const { wrapper, pinia } = await mountWithApp(UiToastHost, { locale: 'de' });
    const toasts = useToastsStore(pinia);
    toasts.success('edition.status.changed', { status: { key: 'enums.editionStatus.ordered' } });
    toasts.failure(new ApiError(409, 'versionConflict'));
    await nextTick();
    const german = wrapper.findAll('.toast .text').map((node) => node.text());
    setLocale('en');
    await nextTick();
    const english = wrapper.findAll('.toast .text').map((node) => node.text());
    expect(english).toHaveLength(2);
    expect(english[0]).not.toBe(german[0]);
    expect(english[1]).not.toBe(german[1]);
    expect(english[0]).toContain('Ordered');
    toasts.clear();
  });

  it('does not stack the same message twice', async () => {
    const { pinia } = await mountWithApp(UiToastHost);
    const toasts = useToastsStore(pinia);
    toasts.error('errors.offline');
    toasts.error('errors.offline');
    expect(toasts.items).toHaveLength(1);
    toasts.clear();
  });
});

describe('UiField', () => {
  it('connects label, hint and error to the control inside', async () => {
    const Host = defineComponent({
      components: { UiField, UiInput },
      template: `<UiField label="Name" hint="So heißt es" error="Pflichtfeld" required><UiInput /></UiField>`,
    });
    const { wrapper } = await mountWithApp(Host);
    const input = wrapper.find('input');
    expect(wrapper.find('label').attributes('for')).toBe(input.attributes('id'));
    expect(input.attributes('required')).toBeDefined();
    expect(input.attributes('aria-invalid')).toBe('true');
    const described = input.attributes('aria-describedby')!.split(' ');
    expect(described.map((id) => wrapper.find(`#${CSS.escape(id)}`).text())).toEqual(['So heißt es', 'Pflichtfeld']);
    expect(wrapper.find('[role="alert"]').text()).toBe('Pflichtfeld');
  });
});

describe('UiInput and UiDateTimeInput', () => {
  it('emits a number or null for type number', async () => {
    const { wrapper } = await mountWithApp(UiInput, { props: { type: 'number', modelValue: null } });
    await wrapper.find('input').setValue('12.5');
    await wrapper.find('input').setValue('');
    expect(wrapper.emitted('update:modelValue')).toEqual([[12.5], [null]]);
  });

  it('keeps the API format YYYY-MM-DDTHH:mm and drops seconds', async () => {
    const { wrapper } = await mountWithApp(UiDateTimeInput, { props: { modelValue: '2026-12-11T16:00:00' } });
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('2026-12-11T16:00');
    await wrapper.find('input').setValue('2026-12-12T09:30');
    await wrapper.find('input').setValue('');
    expect(wrapper.emitted('update:modelValue')).toEqual([['2026-12-12T09:30'], [null]]);
  });
});

describe('UiButton and EditionStatusBadge', () => {
  it('is disabled and busy while loading', async () => {
    const { wrapper } = await mountWithApp(UiButton, { props: { loading: true }, slots: { default: 'Speichern' } });
    expect(wrapper.attributes('disabled')).toBeDefined();
    expect(wrapper.attributes('aria-busy')).toBe('true');
    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });

  it('renders the status from the catalog in the current language', async () => {
    const de = await mountWithApp(EditionStatusBadge, { props: { status: 'delivered' } });
    expect(de.wrapper.text()).toBe('Geliefert');
    expect(de.wrapper.classes()).toContain('status-delivered');
    const en = await mountWithApp(EditionStatusBadge, { props: { status: 'settled' }, locale: 'en' });
    expect(en.wrapper.text()).toBe('Settled');
  });
});

describe('UiTabs', () => {
  it('in-page tabs: selected state, arrow-key navigation', async () => {
    const tabs = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }];
    const { wrapper } = await mountWithApp(UiTabs, { props: { tabs, label: 'Tabs', modelValue: 'a' }, attach: true });
    const buttons = wrapper.findAll('[role="tab"]');
    expect(buttons.map((b) => b.attributes('aria-selected'))).toEqual(['true', 'false', 'false']);
    await buttons[0]!.trigger('keydown', { key: 'ArrowRight' });
    await buttons[0]!.trigger('keydown', { key: 'End' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['b'], ['c']]);
    wrapper.unmount();
  });

  it('router tabs: links, the current one marked', async () => {
    const tabs = ['categories', 'varieties'].map((key) => ({ key, label: key, to: { name: 'assortment', params: { tab: key } } }));
    const { wrapper } = await mountWithApp(UiTabs, { props: { tabs, label: 'Tabs' }, route: '/assortment/varieties' });
    const links = wrapper.findAll('a');
    expect(links.map((l) => l.attributes('href'))).toEqual(['/assortment/categories', '/assortment/varieties']);
    expect(links.map((l) => l.attributes('aria-current'))).toEqual([undefined, 'page']);
  });
});

describe('useDirtyGuard', () => {
  async function formOnEventsPage(dirty: boolean) {
    const { useDirtyGuard } = await import('../src/composables/useDirtyGuard.js');
    const { pendingConfirm, answerConfirm } = await import('../src/composables/useConfirm.js');
    stubApi({ 'GET /api/editions': { editions: [] } }); // the dashboard behind the router and the assortment page load their data
    const Form = defineComponent({ setup: () => (useDirtyGuard(() => dirty), () => h('form')) });
    // The guard belongs to a page the router renders, so the form becomes the events page
    const { router } = await mountWithApp(defineComponent({ components: { RouterView }, template: '<RouterView />' }));
    router.removeRoute('events');
    router.addRoute({ path: '/events', name: 'events', component: Form });
    await router.push('/events');
    await flushPromises();
    return { router, pendingConfirm, answerConfirm };
  }

  it('lets a clean form go without asking', async () => {
    const { router } = await formOnEventsPage(false);
    await router.push('/assortment');
    expect(router.currentRoute.value.name).toBe('assortment');
  });

  it('asks before leaving a form with unsaved changes and stays when the answer is no', async () => {
    const { router, pendingConfirm, answerConfirm } = await formOnEventsPage(true);
    const navigation = router.push('/assortment');
    await flushPromises();
    expect(pendingConfirm.value?.title).toBe('Änderungen verwerfen?');
    answerConfirm(false);
    await navigation;
    expect(router.currentRoute.value.name).toBe('events');
  });

  it('leaves when the user chooses to discard', async () => {
    const { router, answerConfirm } = await formOnEventsPage(true);
    const navigation = router.push('/assortment');
    await flushPromises();
    answerConfirm(true);
    await navigation;
    expect(router.currentRoute.value.name).toBe('assortment');
  });
});
