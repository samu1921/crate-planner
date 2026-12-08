import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Forecast, LatestForecast } from '../src/lib/api/types.js';
import EditionView from '../src/views/EditionView.vue';
import { button, edition, field, sent, settle, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

type Wrapper = Awaited<ReturnType<typeof open>>['wrapper'];
const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(EditionView, { locale: 'en', route: '/editions/e1', attach: true, ...(user && { user }) });
const panel = (wrapper: Wrapper) => wrapper.findAll('section').find((s) => s.find('h2').text() === 'Suggestion')!;

const forecast = (overrides: Partial<Forecast> = {}): Forecast => ({
  forecastId: 'f1',
  edition: { editionId: 'e1', event: 'Weihnachtsfeier', year: 2026, eventDate: '2026-12-11', status: 'draft', orderNumber: null, version: 3 },
  status: 'ok',
  basis: { source: 'event', event: 'Weihnachtsfeier', years: [2025, 2024] },
  categories: [{ category: 'Bier', targetLiters: 45.1, explanation: 'Bier: 45.1 l target' }],
  lines: [
    { article: { id: 'a1', name: 'Kaiser Export' }, variety: 'Export', category: 'Bier', packageLabel: '20 × 0.5 l', unitsPerPackage: 20, suggestedPackages: 5, currentPackages: 4, explanation: 'Export 81 % of 45.1 l: 5 crates' },
    { article: { id: 'a2', name: 'Kaiser Kellerpils' }, variety: 'Pils', category: 'Bier', packageLabel: '20 × 0.33 l', unitsPerPackage: 20, suggestedPackages: 2, currentPackages: 2, explanation: 'Pils 19 %: 2 crates' },
  ],
  removed: [{ variety: 'Wein rosé', sharePercent: 19, movedTo: ['Wein rot', 'Wein weiß'] }],
  missing: [],
  ...overrides,
});

describe('suggestion panel', () => {
  it('runs a suggestion with the chosen options and shows it next to the current order', async () => {
    const api = stubApi({ 'GET /api/editions/e1': edition(), 'POST /api/editions/e1/forecast?locale=en': forecast() });
    const { wrapper } = await open();
    await settle();

    await panel(wrapper).find('details.options > summary').trigger('click');
    // +10 % demand and a headcount of 50
    await field(panel(wrapper), 'Change in demand')!.setValue('10');
    await field(panel(wrapper), 'Headcount')!.setValue('50');
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();

    expect(sent(api, 'POST /api/editions/e1/forecast?locale=en')).toEqual([{ headcount: 50, demandFactor: 1.1 }]);
    const text = panel(wrapper).text();
    expect(text).toContain('Based on Weihnachtsfeier, 2025, 2024 (Own event).');
    expect(text).toContain('Export 81 % of 45.1 l: 5 crates');
    // The category's explanation already names the target: it is shown once, under the category heading
    expect(text).toContain('Bier: 45.1 l target');
    expect(text.match(/45\.1 l target/g)).toHaveLength(1);
    expect(text).not.toContain('Target:');
    expect(text).toContain('Wein rosé (19% of its category) moved to: Wein rot, Wein weiß.');
    // Differences to the current order are marked
    expect(panel(wrapper).findAll('.different').map((e) => e.text())).toEqual(['4 crates']);
    wrapper.unmount();
  });

  it('applies the suggestion with the chosen options and reloads the order', async () => {
    let served = edition();
    const api = stubApi({
      'GET /api/editions/e1': () => served,
      'POST /api/editions/e1/forecast?locale=en': forecast(),
      'POST /api/forecasts/f1/apply': () => {
        served = edition({ version: 4 });
        served.lines[0]!.orderedPackages = 5;
        return served;
      },
    });
    const { wrapper } = await open();
    await settle();
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();

    const boxes = panel(wrapper).findAll('input[type="checkbox"]');
    await boxes[0]!.setValue(true);
    await button(panel(wrapper), 'Apply suggestion')!.trigger('click');
    await settle();

    expect(sent(api, 'POST /api/forecasts/f1/apply')).toEqual([{ overwriteManual: true, keepOthers: false }]);
    expect(panel(wrapper).text()).toContain('This suggestion has been applied to the order.');
    expect(wrapper.find('input[aria-label="Ordered crates of Kaiser Export"]').element).toHaveProperty('value', '5');
    wrapper.unmount();
  });

  it('asks the open questions, adds the answers to the next run and cannot apply before', async () => {
    const needsInput = forecast({
      status: 'needsInput',
      missing: [{ kind: 'initialShareRequired', category: 'Bier', varieties: ['Pils'], question: 'There is no history for Pils: give its share or a fixed quantity.' }],
    });
    let calls = 0;
    const api = stubApi({
      'GET /api/editions/e1': edition(),
      'POST /api/editions/e1/forecast?locale=en': () => (++calls === 1 ? needsInput : forecast()),
    });
    const { wrapper } = await open();
    await settle();
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();

    expect(panel(wrapper).text()).toContain('There is no history for Pils: give its share or a fixed quantity.');
    expect(button(panel(wrapper), 'Apply suggestion')).toBeUndefined();
    const answer = button(panel(wrapper), 'Calculate again with these answers')!;
    expect(answer.attributes('disabled')).toBeDefined();

    await field(panel(wrapper), 'Share of the category')!.setValue('15');
    await answer.trigger('submit');
    await panel(wrapper).find('form.questions').trigger('submit');
    await settle();

    expect(sent(api, 'POST /api/editions/e1/forecast?locale=en')[1]).toEqual({ add: [{ variety: 'v2', initialSharePercent: 15 }] });
    expect(panel(wrapper).text()).not.toContain('Some numbers are missing');
    expect(button(panel(wrapper), 'Apply suggestion')).toBeDefined();
    wrapper.unmount();
  });

  it('asks for a fixed quantity per variety of a category without history', async () => {
    const api = stubApi({
      'GET /api/editions/e1': edition(),
      'POST /api/editions/e1/forecast?locale=en': forecast({
        status: 'needsInput',
        missing: [{ kind: 'categoryDemandUnknown', category: 'Wein', varieties: ['Wein rot'], question: 'No history for the category Wein: give fixed quantities.' }],
      }),
    });
    const { wrapper } = await open();
    await settle();
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();

    const quantity = field(panel(wrapper), 'Quantity (crates or bottles)')!;
    await quantity.setValue('6');
    await panel(wrapper).find('form.questions').trigger('submit');
    await settle();
    expect(sent(api, 'POST /api/editions/e1/forecast?locale=en')[1]).toEqual({ add: [{ variety: 'v3', manualPackages: 6 }] });
    wrapper.unmount();
  });

  it('explains a stale forecast on apply and offers to run it again', async () => {
    stubApi({
      'GET /api/editions/e1': edition(),
      'POST /api/editions/e1/forecast?locale=en': forecast(),
      'POST /api/forecasts/f1/apply': () => jsonResponse({ error: 'forecastStale', details: { currentVersion: 5, forecastVersion: 3 } }, 409),
    });
    const { wrapper } = await open();
    await settle();
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();
    await button(panel(wrapper), 'Apply suggestion')!.trigger('click');
    await settle();

    expect(panel(wrapper).text()).toContain('The order changed since this suggestion');
    expect(button(panel(wrapper), 'Run again')).toBeDefined();
    wrapper.unmount();
  });

  it('keeps a fresh suggestion applicable after a change that does not feed it, such as the location', async () => {
    let served = edition();
    stubApi({
      'GET /api/editions/e1': () => served,
      'POST /api/editions/e1/forecast?locale=en': forecast(),
      'PATCH /api/editions/e1': () => {
        // The version moved on, but the server still says the stored forecast is current
        served = edition({ version: 4, location: 'Gemeindehalle', latestForecast: { ...forecast(), createdAt: '2026-12-01T10:00:00.000Z', appliedAt: null, stale: false } });
        return served;
      },
    });
    const { wrapper } = await open();
    await settle();
    await button(panel(wrapper), 'Suggest quantities')!.trigger('click');
    await settle();

    await field(wrapper.findAll('section').find((s) => s.find('h2').text() === 'Key facts')!, 'Location')!.setValue('Gemeindehalle');
    await wrapper.find('form').trigger('submit');
    await settle();

    expect(panel(wrapper).text()).not.toContain('The order changed since this suggestion');
    expect(button(panel(wrapper), 'Apply suggestion')?.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows the stored forecast with a stale hint and does not allow applying it', async () => {
    const latest: LatestForecast = { ...forecast(), createdAt: '2026-12-01T10:00:00.000Z', appliedAt: null, stale: true };
    stubApi({ 'GET /api/editions/e1': edition({ latestForecast: latest }) });
    const { wrapper } = await open();
    await settle();

    expect(panel(wrapper).text()).toContain('Latest suggestion from');
    expect(panel(wrapper).text()).toContain('The order lines, the headcount or the supplier were changed after this suggestion was calculated');
    expect(button(panel(wrapper), 'Apply suggestion')?.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('lets viewers read the stored forecast but not run or apply anything', async () => {
    const latest: LatestForecast = { ...forecast(), createdAt: '2026-12-01T10:00:00.000Z', appliedAt: null, stale: false };
    stubApi({ 'GET /api/editions/e1': edition({ latestForecast: latest }) });
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    expect(panel(wrapper).text()).toContain('Export 81 % of 45.1 l: 5 crates');
    expect(panel(wrapper).findAll('button')).toHaveLength(0);
    wrapper.unmount();
  });

  it('only suggests for drafts', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ status: 'ordered', orderNumber: 'AB-20261201' }) });
    const { wrapper } = await open();
    await settle();
    expect(button(panel(wrapper), 'Suggest quantities')).toBeUndefined();
    expect(panel(wrapper).text()).toContain('No suggestion has been calculated');
    wrapper.unmount();
  });
});
