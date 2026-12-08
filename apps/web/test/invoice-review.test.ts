import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, pendingConfirm } from '../src/composables/useConfirm.js';
import type { Invoice } from '../src/lib/api/types.js';
import InvoiceView from '../src/views/InvoiceView.vue';
import { button, edition, field, sent, settle, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const summary = { editionId: 'e1', event: 'Weihnachtsfeier', year: 2026, eventDate: '2026-12-11', status: 'delivered' as const, orderNumber: 'AB-1', version: 3 };

const invoice = (overrides: Partial<Invoice> = {}): Invoice => ({
  invoiceId: 'i1',
  edition: summary,
  status: 'pending_review',
  invoiceNo: 'R-4711',
  invoiceDate: '2026-12-12',
  forced: false,
  appliedAt: null,
  validation: { ok: true, discrepancies: [], linesTotal: 105.76, invoiceTotal: 105.76 },
  lines: [
    { lineIndex: 0, description: 'Kaiser Export', status: 'matched', via: 'articleNo', article: { id: 'a1', name: 'Kaiser Export' }, units: 80, candidates: [], candidateVarieties: [] },
    {
      lineIndex: 1,
      description: 'Frucade Orange',
      status: 'unmatched',
      via: null,
      article: null,
      units: null,
      candidates: [{ articleId: 'a4', name: 'Glorietta Pils', packageLabel: '20 × 0,5 l', score: 0.62 }],
      candidateVarieties: [{ id: 'v2', name: 'Pils' }],
    },
    { lineIndex: 2, description: 'Leergut', status: 'deposit', via: null, article: null, units: null, candidates: [], candidateVarieties: [] },
  ],
  unmatchedCount: 1,
  canApply: false,
  consumptionPreview: [],
  ...overrides,
});

const clean = (overrides: Partial<Invoice> = {}) =>
  invoice({
    unmatchedCount: 0,
    canApply: true,
    lines: invoice().lines.map((l) => (l.status === 'unmatched' ? { ...l, status: 'matched' as const, via: 'confirmed' as const, article: { id: 'a4', name: 'Glorietta Pils' }, units: 40, candidates: [] } : l)),
    consumptionPreview: [
      { article: 'Kaiser Export', units: 80, orderedUnits: 80, soldOut: true },
      { article: 'Glorietta Pils', units: 40, orderedUnits: 60, soldOut: false },
    ],
    ...overrides,
  });

const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(InvoiceView, { locale: 'en', route: '/editions/e1/invoice', ...(user && { user }) });
const stubInvoice = (served: () => Invoice, extra: Record<string, unknown> = {}) =>
  stubApi({ 'GET /api/editions/e1': edition({ status: 'delivered' }), 'GET /api/editions/e1/invoice': served, ...extra });
const section = (wrapper: Awaited<ReturnType<typeof open>>['wrapper'], title: string) => wrapper.findAll('section').find((s) => s.find('h2').text() === title)!;

describe('invoice review', () => {
  it('shows lines with match status and candidates, and holds back the preview while lines are open', async () => {
    stubInvoice(() => invoice());
    const { wrapper } = await open();
    await settle();

    const lines = wrapper.findAll('li.line').map((l) => l.text());
    expect(lines[0]).toContain('Kaiser Export');
    expect(lines[0]).toContain('Matched');
    expect(lines[0]).toContain('Article number');
    expect(lines[0]).toContain('80 bottles');
    expect(lines[1]).toContain('Open');
    expect(lines[1]).toContain('Glorietta Pils');
    expect(lines[1]).toContain('62% similar');
    expect(lines[2]).toContain('Deposit');
    expect(section(wrapper, 'Consumption').text()).toContain('Available as soon as every line is matched');
    expect(section(wrapper, 'Apply invoice').text()).toContain('Match the 1 open line first.');
    expect(button(wrapper, 'Apply invoice')?.attributes('disabled')).toBeDefined();
  });

  it('renders the discrepancy sentences the server wrote', async () => {
    stubInvoice(() =>
      invoice({
        validation: {
          ok: false,
          linesTotal: 105.76,
          invoiceTotal: 100,
          discrepancies: [{ kind: 'invoiceTotal', lineIndex: null, message: 'The lines add up to €105.76, but the invoice total is €100.00.' }, { kind: 'lineTotal', lineIndex: 0, message: 'Line 1: quantity × unit price is €73.96, but the line total is €70.00.' }],
        },
      }),
    );
    const { wrapper } = await open();
    await settle();
    const summaryCard = section(wrapper, 'Recorded invoice');
    expect(summaryCard.text()).toContain('2 discrepancies found');
    expect(summaryCard.text()).toContain('The lines add up to €105.76, but the invoice total is €100.00.');
    expect(wrapper.findAll('li.line')[0]!.classes()).toContain('discrepant');
  });

  it('maps an open line to a candidate, remembers it, and then allows applying', async () => {
    let served = invoice();
    const api = stubInvoice(() => served, {
      'POST /api/invoices/i1/mapping': () => (served = clean()),
    });
    const { wrapper } = await open();
    await settle();

    await wrapper.find('input[type="radio"][value="c:a4"]').setValue(true);
    expect(button(wrapper, 'Save 1 mapping')).toBeDefined();
    await button(wrapper, 'Save 1 mapping')!.trigger('click');
    await settle();

    expect(sent(api, 'POST /api/invoices/i1/mapping')).toEqual([{ mappings: [{ lineIndex: 1, articleId: 'a4' }], rememberAlias: true }]);
    expect(wrapper.text()).toContain('All lines are matched to an article.');
    // Now the preview is there: invoiced vs. ordered bottles and the sold-out marker
    expect(section(wrapper, 'Consumption').text()).toContain('Kaiser Export');
    expect(section(wrapper, 'Consumption').text()).toContain('Sold out');
    expect(button(wrapper, 'Apply invoice')?.attributes('disabled')).toBeUndefined();
  });

  it('creates a new article for a line', async () => {
    let served = invoice();
    const api = stubInvoice(() => served, { 'POST /api/invoices/i1/mapping': () => (served = clean()) });
    const { wrapper } = await open();
    await settle();

    await wrapper.find('input[type="radio"][value="new"]').setValue(true);
    const open_ = wrapper.findAll('li.line')[1]!;
    expect((field(open_, 'Name')!.element as HTMLInputElement).value).toBe('Frucade Orange');
    await field(open_, 'Volume per bottle')!.setValue('0.5');
    await field(open_, 'Bottles per package')!.setValue('20');
    // The variety suggested by the match comes first and is preselected
    expect((field(open_, 'Variety')!.element as HTMLSelectElement).value).toBe('v2');
    await wrapper.find('input[type="checkbox"]').setValue(false);
    await button(wrapper, 'Save 1 mapping')!.trigger('click');
    await settle();

    expect(sent(api, 'POST /api/invoices/i1/mapping')).toEqual([
      { mappings: [{ lineIndex: 1, newArticle: { variety: 'v2', name: 'Frucade Orange', volumeMl: 500, unitsPerPackage: 20 } }], rememberAlias: false },
    ]);
  });

  it('applies a clean invoice after confirming and links back to the settled edition', async () => {
    let served = clean();
    const api = stubInvoice(() => served, {
      'POST /api/invoices/i1/apply': () => {
        served = clean({ status: 'applied', appliedAt: '2026-12-13T09:00:00.000Z' });
        return { ...served, edition: edition({ status: 'settled' }) };
      },
    });
    const { wrapper } = await open();
    await settle();

    await button(wrapper, 'Apply invoice')!.trigger('click');
    expect(pendingConfirm.value?.title).toBe('Apply invoice?');
    answerConfirm(true);
    await settle();

    expect(sent(api, 'POST /api/invoices/i1/apply')).toEqual([{ force: false }]);
    const card = section(wrapper, 'Apply invoice');
    expect(card.text()).toContain('is settled with this invoice');
    expect(button(card, 'To the edition')?.attributes('href')).toBe('/editions/e1');
  });

  it('applies despite discrepancies only after the explicit choice, and says what it means', async () => {
    const withDiscrepancy = clean({ validation: { ok: false, linesTotal: 105.76, invoiceTotal: 100, discrepancies: [{ kind: 'invoiceTotal', lineIndex: null, message: 'Totals differ.' }] } });
    const api = stubInvoice(() => withDiscrepancy, {
      'POST /api/invoices/i1/apply': () => ({ ...withDiscrepancy, status: 'applied', forced: true, edition: edition({ status: 'settled' }) }),
    });
    const { wrapper } = await open();
    await settle();

    const card = section(wrapper, 'Apply invoice');
    expect(card.text()).toContain('marked as applied by force');
    expect(button(card, 'Apply invoice')?.attributes('disabled')).toBeDefined();
    await card.find('input[type="checkbox"]').setValue(true);
    await button(card, 'Apply anyway')!.trigger('click');
    expect(pendingConfirm.value?.message).toContain('has discrepancies');
    answerConfirm(true);
    await settle();
    expect(sent(api, 'POST /api/invoices/i1/apply')).toEqual([{ force: true }]);
  });

  it('shows a refusal of the server inline and reloads the invoice', async () => {
    const api = stubInvoice(() => clean(), {
      'POST /api/invoices/i1/apply': () => jsonResponse({ error: 'invoiceDiscrepancies', details: { discrepancies: [] } }, 409),
    });
    const { wrapper } = await open();
    await settle();
    const before = api.mock.calls.filter(([url]) => url === '/api/editions/e1/invoice').length;
    await button(wrapper, 'Apply invoice')!.trigger('click');
    answerConfirm(true);
    await settle();

    expect(section(wrapper, 'Apply invoice').find('[role="alert"]').text()).toBe('The invoice has discrepancies.');
    expect(api.mock.calls.filter(([url]) => url === '/api/editions/e1/invoice').length).toBeGreaterThan(before);
  });

  it('replaces a recorded invoice by recording it again', async () => {
    stubInvoice(() => invoice());
    const { wrapper } = await open();
    await settle();
    await button(wrapper, 'Record again')!.trigger('click');
    expect(wrapper.text()).toContain('This replaces the recorded invoice.');
    await button(wrapper, 'Cancel')!.trigger('click');
    expect(wrapper.text()).toContain('Recorded invoice');
  });

  it('is read-only for viewers', async () => {
    stubInvoice(() => invoice());
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    expect(wrapper.findAll('li.line')[1]!.text()).toContain('Not matched to an article yet.');
    expect(wrapper.find('input[type="radio"]').exists()).toBe(false);
    expect(button(wrapper, 'Apply invoice')).toBeUndefined();
    expect(button(wrapper, 'Record again')).toBeUndefined();
    expect(wrapper.text()).toContain('An editor applies the invoice.');
  });
});
