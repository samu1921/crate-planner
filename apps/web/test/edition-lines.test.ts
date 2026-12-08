import { defineComponent } from 'vue';
import { RouterView } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm } from '../src/composables/useConfirm.js';
import EditionView from '../src/views/EditionView.vue';
import { button, edition, sent, settle, stubApi } from './edition.fixtures.js';
import { mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(EditionView, { locale: 'en', route: '/editions/e1', attach: true, ...(user && { user }) });
const stepperFor = (wrapper: Awaited<ReturnType<typeof open>>['wrapper'], name: string) => wrapper.find(`input[aria-label="Ordered crates of ${name}"]`);
const linesCard = (wrapper: Awaited<ReturnType<typeof open>>['wrapper']) => wrapper.findAll('section').find((s) => s.find('h2').text() === 'Order')!;

describe('order lines', () => {
  it('groups lines by category and totals crates, bottles and litres', async () => {
    stubApi({ 'GET /api/editions/e1': edition() });
    const { wrapper } = await open();
    await settle();

    const card = linesCard(wrapper);
    expect(card.findAll('h3').map((h) => h.text())).toEqual(['Bier', 'Wein']);
    expect(card.text()).toContain('Export 81 % of Bier');
    expect(card.find('.totals').text()).toContain('6 crates');
    expect(card.find('.totals').text()).toContain('126 bottles');
    // Wine is counted in bottles, so a package of one is not a crate
    expect(card.text()).toContain('6 bottles');
    wrapper.unmount();
  });

  it('collects changes and saves them in one merge request, then updates the totals', async () => {
    let served = edition();
    const api = stubApi({
      'GET /api/editions/e1': () => served,
      'PUT /api/editions/e1/lines': () => {
        served = edition({ version: 4 });
        served.lines[0]!.orderedPackages = 5;
        served.lines[0]!.manualOverride = true;
        served.lines[0]!.origin = 'manual';
        return served;
      },
    });
    const { wrapper } = await open();
    await settle();

    const stepper = stepperFor(wrapper, 'Kaiser Export');
    await stepper.element.parentElement!.querySelectorAll('button')[1]!.click();
    await settle();
    const card = linesCard(wrapper);
    expect(card.find('.savebar').text()).toContain('1 unsaved change');
    expect(card.find('.totals').text()).toContain('7 crates');

    await button(card, 'Save order')!.trigger('click');
    await settle();

    expect(sent(api, 'PUT /api/editions/e1/lines')).toEqual([{ mode: 'merge', lines: [{ articleId: 'a1', packages: 5 }] }]);
    expect(linesCard(wrapper).find('.savebar').exists()).toBe(false);
    expect(linesCard(wrapper).text()).toContain('Changed by hand');
    wrapper.unmount();
  });

  it('adds an article of the edition’s supplier and removes a line', async () => {
    const api = stubApi({ 'GET /api/editions/e1': edition(), 'PUT /api/editions/e1/lines': edition({ version: 4 }) });
    const { wrapper } = await open();
    await settle();

    const card = linesCard(wrapper);
    const picker = card.find('input[role="combobox"]');
    await picker.trigger('focus');
    const choices = card.findAll('[role="option"]').map((o) => o.find('.label').text());
    // Not the article of another supplier, not an inactive one, not one that is already ordered
    expect(choices).toEqual(['Glorietta Pils']);
    await card.find('[role="option"]').trigger('mousedown');
    await settle();
    expect(stepperFor(wrapper, 'Glorietta Pils').exists()).toBe(true);

    await card.find('button[aria-label="Remove Kaiser Kellerpils"]').trigger('click');
    expect(card.text()).toContain('will be removed');
    await button(card, 'Save order')!.trigger('click');
    await settle();

    expect(sent(api, 'PUT /api/editions/e1/lines')).toEqual([
      { mode: 'merge', lines: expect.arrayContaining([{ articleId: 'a4', packages: 1 }, { articleId: 'a2', packages: 0 }]) },
    ]);
    wrapper.unmount();
  });

  it('asks before leaving with unsaved line changes', async () => {
    stubApi({ 'GET /api/editions/e1': edition() });
    // The guard belongs to a page the router renders
    const { wrapper, router } = await mountWithApp(defineComponent({ components: { RouterView }, template: '<RouterView />' }), { locale: 'en', route: '/editions/e1' });
    await vi.waitFor(() => expect(wrapper.find('input[aria-label="Ordered crates of Kaiser Export"]').exists()).toBe(true));
    await stepperFor(wrapper, 'Kaiser Export').element.parentElement!.querySelectorAll('button')[1]!.click();
    await settle();

    const leaving = router.push('/events');
    await settle();
    answerConfirm(false);
    await leaving;
    expect(router.currentRoute.value.fullPath).toBe('/editions/e1');
    wrapper.unmount();
  });

  it('shows consumption against the order after settlement and pins sold out by hand', async () => {
    const settled = edition({ status: 'settled' });
    settled.lines[0]!.consumedUnits = 57;
    settled.lines[0]!.orderedPackages = 6;
    settled.lines[1]!.consumedUnits = 40;
    settled.lines[2]!.consumedUnits = 6;
    settled.lines[2]!.soldOut = true;
    const api = stubApi({ 'GET /api/editions/e1': settled, 'PATCH /api/editions/e1/lines/l2': settled });
    const { wrapper } = await open();
    await settle();

    const card = linesCard(wrapper);
    expect(card.text()).toContain('57 of 120 bottles (28.5 l)');
    expect(card.text()).toContain('40 of 40 bottles');
    expect(card.find('input[aria-label="Ordered crates of Kaiser Export"]').exists()).toBe(false);

    const soldOut = card.findAll('input[type="checkbox"]');
    expect(soldOut.map((c) => (c.element as HTMLInputElement).checked)).toEqual([false, false, true]);
    await soldOut[1]!.setValue(true);
    await settle();
    expect(sent(api, 'PATCH /api/editions/e1/lines/l2')).toEqual([{ soldOut: true }]);
    wrapper.unmount();
  });

  it('edits a line note and sends only the changed note', async () => {
    const withNote = edition();
    withNote.lines[1]!.note = 'cold please';
    const api = stubApi({ 'GET /api/editions/e1': withNote, 'PUT /api/editions/e1/lines': withNote });
    const { wrapper } = await open();
    await settle();

    const card = linesCard(wrapper);
    expect((card.find('input[aria-label="Note for Kaiser Kellerpils"]').element as HTMLInputElement).value).toBe('cold please');
    await card.find('input[aria-label="Note for Kaiser Export"]').setValue('  pallet at the gate ');
    await card.find('input[aria-label="Note for Kaiser Kellerpils"]').setValue('');
    await button(card, 'Save order')!.trigger('click');
    await settle();

    // Quantities stay as they are, notes are trimmed and an emptied note clears (null)
    expect(sent(api, 'PUT /api/editions/e1/lines')).toEqual([
      { mode: 'merge', lines: [{ articleId: 'a1', packages: 4, note: 'pallet at the gate' }, { articleId: 'a2', packages: 2, note: null }] },
    ]);
    wrapper.unmount();
  });

  it('shows notes read-only to viewers', async () => {
    const withNote = edition();
    withNote.lines[0]!.note = 'pallet at the gate';
    stubApi({ 'GET /api/editions/e1': withNote });
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    expect(linesCard(wrapper).text()).toContain('pallet at the gate');
    expect(linesCard(wrapper).findAll('input')).toHaveLength(0);
    wrapper.unmount();
  });

  it('is read-only for viewers', async () => {
    stubApi({ 'GET /api/editions/e1': edition() });
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    const card = linesCard(wrapper);
    expect(card.findAll('input')).toHaveLength(0);
    expect(card.findAll('button')).toHaveLength(0);
    expect(card.text()).toContain('4 crates');
    wrapper.unmount();
  });
});
