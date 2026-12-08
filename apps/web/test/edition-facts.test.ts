import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EditionView from '../src/views/EditionView.vue';
import { button, edition, field, sent, settle, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

/** The key facts section: other sections have fields of the same name (the suggestion options also ask for a headcount) */
const facts = (wrapper: VueWrapper) => wrapper.findAll('section').find((section) => section.find('h2').text() === 'Key facts')!;

const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(EditionView, { locale: 'en', route: '/editions/e1', ...(user && { user }) });

describe('edition key facts', () => {
  it('sends only the changed fields with the version that was loaded', async () => {
    const api = stubApi({
      'GET /api/editions/e1': edition(),
      'PATCH /api/editions/e1': edition({ version: 4, location: 'Gemeindehalle' }),
    });
    const { wrapper } = await open();
    await settle();

    expect(button(wrapper, 'Save')?.attributes('disabled')).toBeDefined();
    const location = field(facts(wrapper), 'Location')!;
    expect((location.element as HTMLInputElement).value).toBe('Vereinsheim');
    await location.setValue('Gemeindehalle');
    await field(facts(wrapper), 'Headcount')!.setValue('45');
    await wrapper.find('form').trigger('submit');
    await settle();

    expect(sent(api, 'PATCH /api/editions/e1')).toEqual([{ expectedVersion: 3, location: 'Gemeindehalle', headcount: 45 }]);
    wrapper.unmount();
  });

  it('shows the club default as placeholder for the orderer and clears a field with null', async () => {
    const api = stubApi({
      'GET /api/editions/e1': edition({ ordererName: 'Hans Beispiel' }),
      'PATCH /api/editions/e1': edition({ version: 4 }),
    });
    const { wrapper } = await open();
    await settle();

    const phone = field(wrapper, 'Phone')!;
    expect(phone.attributes('placeholder')).toBe('0711 1');
    const name = field(wrapper, 'Name')!;
    expect((name.element as HTMLInputElement).value).toBe('Hans Beispiel');
    await name.setValue('');
    await wrapper.find('form').trigger('submit');
    await settle();
    expect(sent(api, 'PATCH /api/editions/e1')).toEqual([{ expectedVersion: 3, ordererName: null }]);
  });

  it('keeps the input and offers a reload when someone else changed the edition', async () => {
    let served = edition();
    stubApi({
      'GET /api/editions/e1': () => served,
      'PATCH /api/editions/e1': () => jsonResponse({ error: 'versionConflict', details: { currentVersion: 4 } }, 409),
    });
    const { wrapper } = await open();
    await settle();

    const location = field(facts(wrapper), 'Location')!;
    await location.setValue('Gemeindehalle');
    await wrapper.find('form').trigger('submit');
    await settle();

    expect(wrapper.text()).toContain('Changed in the meantime');
    expect((field(facts(wrapper), 'Location')!.element as HTMLInputElement).value).toBe('Gemeindehalle');

    served = edition({ version: 4, location: 'Aula' });
    await button(wrapper, 'Reload')!.trigger('click');
    await settle();
    expect((field(facts(wrapper), 'Location')!.element as HTMLInputElement).value).toBe('Aula');
    expect(wrapper.text()).not.toContain('Changed in the meantime');
  });

  it('labels the handover time after the chosen handover type', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ handover: 'pickup' }) });
    const { wrapper } = await open();
    await settle();
    expect(field(wrapper, 'Pickup date and time')).toBeDefined();
    await field(wrapper, 'Handover')!.setValue('delivery');
    expect(field(wrapper, 'Delivery date and time')).toBeDefined();
  });

  it('shows plain values and no form to viewers', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ headcount: 45, notes: 'Bitte bis 16 Uhr' }) });
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.text()).toContain('Vereinsheim');
    expect(wrapper.text()).toContain('Bitte bis 16 Uhr');
    expect(wrapper.text()).toContain('12/10/2026, 16:00');
    expect(button(wrapper, 'Save')).toBeUndefined();
  });
});
