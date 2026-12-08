import { afterEach, describe, expect, it, vi } from 'vitest';
import HistoryTable from '../src/components/edition/HistoryTable.vue';
import { button, settle, stubApi } from './edition.fixtures.js';
import { mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const cell = (year: number, ordered: number, consumed: number | null, extra: Record<string, unknown> = {}) => ({
  year, orderedUnits: ordered, consumedUnits: consumed, orderedLiters: ordered * 0.5, consumedLiters: consumed === null ? null : consumed * 0.5, soldOut: false, ...extra,
});
const history = {
  event: { id: 'ev1', name: 'Weihnachtsfeier' },
  editions: [
    { editionId: 'e1', year: 2026, status: 'draft', headcount: null, orderAssumed: false },
    { editionId: 'e2', year: 2025, status: 'settled', headcount: 60, orderAssumed: true },
    { editionId: 'e3', year: 2024, status: 'settled', headcount: null, orderAssumed: false },
  ],
  categories: [
    {
      categoryId: 'c1',
      category: 'Bier',
      totals: [{ year: 2026, orderedLiters: 60, consumedLiters: null }, { year: 2025, orderedLiters: 50, consumedLiters: 36.1 }, { year: 2024, orderedLiters: 40, consumedLiters: 38 }],
      varieties: [
        { varietyId: 'v1', variety: 'Export', cells: [cell(2026, 80, null), cell(2025, 80, 57), cell(2024, 60, 60, { soldOut: true })] },
        { varietyId: 'v2', variety: 'Pils', cells: [cell(2026, 20, null), cell(2025, 20, 15), cell(2024, 20, 18)] },
      ],
    },
  ],
};

async function mountHistory() {
  const api = stubApi({ 'GET /api/events/ev1/history?maxEditions=6': history });
  const result = await mountWithApp(HistoryTable, { locale: 'en', props: { editionId: 'e1', eventId: 'ev1' } });
  await settle();
  return { api, ...result };
}

describe('history table', () => {
  it('has one column per edition, newest first, with status and assumed markers', async () => {
    const { wrapper } = await mountHistory();
    const headers = wrapper.findAll('thead tr:first-child th').map((th) => th.text());
    expect(headers[0]).toBe('Variety');
    expect(headers.slice(1).map((h) => h.slice(0, 4))).toEqual(['2026', '2025', '2024']);
    expect(headers[1]).toContain('Draft');
    expect(headers[2]).toContain('Assumed');
    expect(headers[2]).toContain('60 people');
    expect(wrapper.find('th.current').text()).toContain('2026');
  });

  it('shows ordered / consumed per variety in bottles, a dash while unsettled and the sold-out marker', async () => {
    const { wrapper } = await mountHistory();
    const rows = wrapper.findAll('tbody tr').map((tr) => tr.findAll('th, td').map((c) => c.text()));
    expect(rows[0]![0]).toBe('Bier');
    expect(rows[1]).toEqual(['Export', '80 / –', '80 / 57', '60 / 60 Sold out']);
    expect(rows[2]).toEqual(['Pils', '20 / –', '20 / 15', '20 / 18']);
  });

  it('switches to litres; category rows always show litres', async () => {
    const { wrapper } = await mountHistory();
    expect(wrapper.find('tbody tr.category').text()).toContain('50.0 l / 36.1 l');
    await button(wrapper, 'Litres')!.trigger('click');
    const export_ = wrapper.findAll('tbody tr')[1]!.findAll('td').map((c) => c.text());
    expect(export_).toEqual(['40.0 l / –', '40.0 l / 28.5 l', '30.0 l / 30.0 l Sold out']);
    expect(button(wrapper, 'Litres')!.attributes('aria-pressed')).toBe('true');
  });

  it('says so when there is nothing to compare', async () => {
    stubApi({ 'GET /api/events/ev1/history?maxEditions=6': { ...history, editions: [], categories: [] } });
    const { wrapper } = await mountWithApp(HistoryTable, { locale: 'en', props: { editionId: 'e1', eventId: 'ev1' } });
    await settle();
    expect(wrapper.text()).toContain('There are no earlier editions of this event yet.');
  });
});
