import { afterEach, describe, expect, it, vi } from 'vitest';
import InvoiceView from '../src/views/InvoiceView.vue';
import { button, edition, field, sent, settle, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const noInvoice = () => jsonResponse({ error: 'notFound', details: { entity: 'invoice' } }, 404);
const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(InvoiceView, { locale: 'en', route: '/editions/e1/invoice', ...(user && { user }) });

describe('invoice entry', () => {
  it('shows the entry form while no invoice was recorded and keeps submit disabled until it is complete', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ status: 'delivered' }), 'GET /api/editions/e1/invoice': noInvoice });
    const { wrapper } = await open();
    await settle();

    expect(wrapper.text()).toContain('Record invoice');
    expect(button(wrapper, 'Record invoice')?.attributes('disabled')).toBeDefined();
  });

  it('pastes lines from a table and records them as printed', async () => {
    const recorded = { invoiceId: 'i1', edition: edition().editionId, status: 'pending_review', lines: [], validation: { ok: true, discrepancies: [], linesTotal: 0, invoiceTotal: 0 }, unmatchedCount: 0, canApply: true, consumptionPreview: [], invoiceNo: null, invoiceDate: null, forced: false, appliedAt: null };
    let invoice: unknown = null;
    const api = stubApi({
      'GET /api/editions/e1': edition({ status: 'delivered' }),
      'GET /api/editions/e1/invoice': () => (invoice ?? noInvoice()),
      'PUT /api/editions/e1/invoice': () => (invoice = { ...recorded, edition: { editionId: 'e1', event: 'Weihnachtsfeier', year: 2026, eventDate: null, status: 'delivered', orderNumber: null, version: 3 } }),
    });
    const { wrapper } = await open();
    await settle();

    await wrapper.find('details.paste > summary').trigger('click');
    await field(wrapper, 'Table text')!.setValue('536\tKaiser Export\t4\t20 x 0,50 l\t18,49\t73,96\n7020\tCoca-Cola\t2\t24 x 0,33 l\t15,90\t31,80\nPfand\t1\t3,00\t3,00');
    await button(wrapper, 'Add pasted lines')!.trigger('click');
    expect(wrapper.find('[role="status"]').text()).toBe('3 lines added.');
    expect(wrapper.findAll('li.row')).toHaveLength(3);
    // The invoice total is prefilled from the lines
    expect((field(wrapper, 'Invoice total')!.element as HTMLInputElement).value).toBe('108.76');

    await field(wrapper, 'Invoice number')!.setValue('R-4711');
    await field(wrapper, 'Invoice date')!.setValue('2026-12-12');
    await wrapper.find('form').trigger('submit');
    await settle();

    expect(sent(api, 'PUT /api/editions/e1/invoice')).toEqual([
      {
        invoiceNo: 'R-4711',
        invoiceDate: '2026-12-12',
        total: 108.76,
        lines: [
          { supplierArticleNo: '536', description: 'Kaiser Export', quantity: 4, packageHint: '20 x 0,50 l', unitPrice: 18.49, lineTotal: 73.96 },
          { supplierArticleNo: '7020', description: 'Coca-Cola', quantity: 2, packageHint: '24 x 0,33 l', unitPrice: 15.9, lineTotal: 31.8 },
          { supplierArticleNo: null, description: 'Pfand', quantity: 1, packageHint: null, unitPrice: 3, lineTotal: 3 },
        ],
      },
    ]);
    // The review takes over
    expect(wrapper.text()).toContain('Recorded invoice');
  });

  it('adds and removes rows by hand and shows the sum of the lines next to the total', async () => {
    stubApi({ 'GET /api/editions/e1': edition(), 'GET /api/editions/e1/invoice': noInvoice });
    const { wrapper } = await open();
    await settle();

    await field(wrapper, 'Description')!.setValue('Kaiser Export');
    await field(wrapper, 'Line total')!.setValue('73.96');
    expect(wrapper.text()).toContain('The lines add up to');
    await button(wrapper, 'Add a line')!.trigger('click');
    expect(wrapper.findAll('li.row')).toHaveLength(2);
    await wrapper.find('button[aria-label="Remove line 2"]').trigger('click');
    expect(wrapper.findAll('li.row')).toHaveLength(1);
  });

  it('shows the server error inline', async () => {
    stubApi({
      'GET /api/editions/e1': edition(),
      'GET /api/editions/e1/invoice': noInvoice,
      'PUT /api/editions/e1/invoice': () => jsonResponse({ error: 'validation', details: [{ path: 'lines.0.quantity' }] }, 400),
    });
    const { wrapper } = await open();
    await settle();
    await field(wrapper, 'Description')!.setValue('Kaiser Export');
    await field(wrapper, 'Quantity')!.setValue('4');
    await field(wrapper, 'Unit price')!.setValue('18.49');
    await field(wrapper, 'Line total')!.setValue('73.96');
    await field(wrapper, 'Invoice total')!.setValue('73.96');
    await wrapper.find('form').trigger('submit');
    await settle();
    expect(wrapper.find('[role="alert"]').text()).toContain('The input is invalid');
  });

  it('shows viewers an explanation instead of a form', async () => {
    stubApi({ 'GET /api/editions/e1': edition(), 'GET /api/editions/e1/invoice': noInvoice });
    const { wrapper } = await open({ role: 'viewer' });
    await settle();
    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.text()).toContain('No invoice recorded');
  });
});
