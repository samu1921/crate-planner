import { flushPromises } from '@vue/test-utils';
import type { Pinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import { useToastsStore } from '../src/stores/toasts.js';
import AssortmentView from '../src/views/AssortmentView.vue';
import { jsonResponse, mountWithApp, stubFetch } from './helpers.js';

const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  // Unmount first: the wrappers are attached to the body and would otherwise update detached nodes
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const categories = [
  { id: 'c1', name: 'Saft', bufferPercent: 25, sortOrder: 10 },
  { id: 'c2', name: 'Bier', bufferPercent: 15, sortOrder: 20 },
];
const varieties = [
  { id: 'v1', name: 'Orangensaft', category: 'Saft', categoryId: 'c1', substitute: null, substituteVarietyId: null, substituteFactor: 1, active: true, sortOrder: 1 },
  { id: 'v2', name: 'Apfelsaft', category: 'Saft', categoryId: 'c1', substitute: 'Orangensaft', substituteVarietyId: 'v1', substituteFactor: 0.5, active: true, sortOrder: 2 },
  { id: 'v3', name: 'Pils', category: 'Bier', categoryId: 'c2', substitute: null, substituteVarietyId: null, substituteFactor: 1, active: true, sortOrder: 1 },
];
const articles = [
  { id: 'a1', name: 'Granini Orange', supplier: 'Getränke Muster', supplierId: 's1', variety: 'Orangensaft', varietyId: 'v1', supplierArticleNo: '4711', volumeMl: 1000, unitsPerPackage: 6, packageLabel: '6 × 1,0 l', customPackageLabel: null, active: true },
  { id: 'a2', name: 'Alt Pils', supplier: 'Brauerei Alt', supplierId: 's2', variety: 'Pils', varietyId: 'v3', supplierArticleNo: null, volumeMl: 500, unitsPerPackage: 20, packageLabel: 'Kiste Alt', customPackageLabel: 'Kiste Alt', active: false },
];
const suppliers = [
  { id: 's1', name: 'Getränke Muster', contactPerson: 'Hans Muster', phone: '0123', email: 'muster@example.org', address: 'Hauptstr. 1' },
  { id: 's2', name: 'Brauerei Alt', contactPerson: null, phone: null, email: null, address: null },
];

interface Call {
  method: string;
  url: string;
  body: unknown;
}

/** An API double that serves the fixtures and records writes; `fail` answers matching writes with an error. */
function api(fail: Record<string, { status: number; error: string }> = {}) {
  const calls: Call[] = [];
  const mock = stubFetch(async (url, init) => {
    const method = init.method ?? 'GET';
    if (method === 'GET') {
      if (url === '/api/categories') return { categories };
      if (url === '/api/varieties') return { varieties };
      if (url.startsWith('/api/articles')) return { articles };
      if (url === '/api/suppliers') return { suppliers };
      return jsonResponse({ error: 'notFound' }, 404);
    }
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ method, url, body });
    const failure = fail[`${method} ${url}`];
    if (failure) return jsonResponse({ error: failure.error }, failure.status);
    return method === 'DELETE' ? new Response(null, { status: 204 }) : { category: {}, variety: {}, article: {}, supplier: {} };
  });
  return { calls, mock };
}

const Harness = (view: unknown) => defineComponent({ render: () => [h(view as never), h(UiConfirmDialog)] });

async function mountTab(tab: string, role: 'viewer' | 'editor' | 'admin' = 'admin') {
  const result = await mountWithApp(Harness(AssortmentView), { user: { role }, locale: 'en', route: `/assortment/${tab}`, attach: true });
  mounted.push(result.wrapper);
  return result;
}

const toasts = (pinia: Pinia) => useToastsStore(pinia).items.map((toast) => toast.text);

function control<T extends HTMLElement>(label: string): T {
  // The page behind the dialog has fields of the same name (the article filters)
  const scope = document.querySelector('[role="dialog"]') ?? document;
  const el = [...scope.querySelectorAll('label')].find((l) => l.textContent?.replace(/\s*\*$/, '').trim() === label);
  if (!el) throw new Error(`no field "${label}"`);
  return document.getElementById(el.htmlFor) as T;
}
async function fill(label: string, value: string) {
  const el = control<HTMLInputElement | HTMLSelectElement>(label);
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  await flushPromises();
}
const button = (text: string) => {
  const el = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button "${text}"`);
  return el;
};
const click = async (text: string) => {
  button(text).click();
  await flushPromises();
};
const clickLabelled = async (label: string) => {
  (document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click();
  await flushPromises();
};

describe('categories', () => {
  it('lists categories with buffer and number of varieties', async () => {
    api();
    const { wrapper } = await mountTab('categories');
    const text = wrapper.text();
    expect(text).toContain('Saft');
    expect(text).toContain('25%');
    // Saft has two varieties, Bier one
    const rows = wrapper.findAll('tbody tr').map((row) => row.text());
    expect(rows[0]).toContain('2');
    expect(rows[1]).toContain('1');
  });

  it('creates a category with the default buffer of 25 percent', async () => {
    const { calls } = api();
    await mountTab('categories');
    await click('New category');
    expect((control<HTMLInputElement>('Buffer')).value).toBe('25');
    await fill('Name', 'Wasser');
    await click('Create');
    expect(calls).toEqual([{ method: 'POST', url: '/api/categories', body: { name: 'Wasser', bufferPercent: 25 } }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows a field error instead of sending an empty name', async () => {
    const { calls } = api();
    await mountTab('categories');
    await click('New category');
    await click('Create');
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Please enter a name.');
  });

  it('shows a taken name inline under the name field', async () => {
    api({ 'POST /api/categories': { status: 409, error: 'nameTaken' } });
    await mountTab('categories');
    await click('New category');
    await fill('Name', 'Saft');
    await click('Create');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('This name is already taken.');
  });

  it('moves a category down by renumbering the sort order', async () => {
    const { calls } = api();
    await mountTab('categories');
    await clickLabelled('Move Saft down');
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ['/api/categories/c2', { sortOrder: 10 }],
      ['/api/categories/c1', { sortOrder: 20 }],
    ]);
  });

  it('moves a variety within its category by renumbering only that category', async () => {
    const { calls } = api();
    await mountTab('varieties');
    await clickLabelled('Move Orangensaft down');
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ['/api/varieties/v2', { sortOrder: 10 }],
      ['/api/varieties/v1', { sortOrder: 20 }],
    ]);
  });

  it('explains inUse when a category cannot be deleted', async () => {
    const { calls } = api({ 'DELETE /api/categories/c1': { status: 409, error: 'inUse' } });
    const { pinia } = await mountTab('categories');
    await clickLabelled('Delete Saft');
    await click('Delete');
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/categories/c1', body: undefined }]);
    expect(toasts(pinia)).toEqual(['“Saft” still contains varieties. Move or delete them first.']);
  });

  it('deletes after confirmation and reports it', async () => {
    api();
    const { pinia } = await mountTab('categories');
    await clickLabelled('Delete Bier');
    expect(document.body.textContent).toContain('Delete category “Bier”?');
    await click('Delete');
    expect(toasts(pinia)).toEqual(['Category “Bier” deleted.']);
  });

  it('asks before discarding a half-filled dialog', async () => {
    api();
    await mountTab('categories');
    await click('New category');
    await fill('Name', 'Wasser');
    await click('Cancel');
    expect(document.body.textContent).toContain('Discard changes?');
    await click('Keep editing');
    expect(control<HTMLInputElement>('Name').value).toBe('Wasser');
    await click('Cancel');
    await click('Discard and leave');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('varieties', () => {
  it('groups varieties by category and shows the substitute with its factor', async () => {
    api();
    const { wrapper } = await mountTab('varieties');
    const sections = wrapper.findAll('section');
    expect(sections[0]!.text()).toContain('Saft');
    expect(sections[0]!.text()).toContain('Apfelsaft');
    expect(sections[0]!.text()).toContain('Orangensaft × 0.5');
    expect(sections[1]!.text()).toContain('Pils');
  });

  it('saves a substitute with factor and explains what it does', async () => {
    const { calls } = api();
    await mountTab('varieties');
    await clickLabelled('Edit Orangensaft');
    expect(document.body.textContent).toContain('its share goes to the substitute');
    expect(document.body.textContent).not.toContain('Factor');
    await fill('Substitute variety', 'v2');
    await fill('Factor', '0.8');
    await click('Save');
    expect(calls).toEqual([
      { method: 'PATCH', url: '/api/varieties/v1', body: { name: 'Orangensaft', categoryId: 'c1', substituteVarietyId: 'v2', substituteFactor: 0.8, active: true } },
    ]);
  });

  it('shows the cycle error under the substitute field', async () => {
    api({ 'PATCH /api/varieties/v1': { status: 400, error: 'substituteCycle' } });
    await mountTab('varieties');
    await clickLabelled('Edit Orangensaft');
    await fill('Substitute variety', 'v2');
    await click('Save');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('The substitute varieties form a cycle.');
    // The dialog stays open so the choice can be changed
    expect(control<HTMLSelectElement>('Substitute variety').value).toBe('v2');
  });

  it('preselects the category when adding from a group', async () => {
    const { calls } = api();
    await mountTab('varieties');
    await click('Add to Bier');
    expect(control<HTMLSelectElement>('Category').value).toBe('c2');
    await fill('Name', 'Weizen');
    await click('Create');
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/varieties', body: { name: 'Weizen', categoryId: 'c2', substituteVarietyId: null, active: true } });
  });
});

describe('articles', () => {
  it('hides inactive articles until asked and filters by supplier and search', async () => {
    api();
    const { wrapper } = await mountTab('articles');
    expect(wrapper.text()).toContain('Granini Orange');
    expect(wrapper.text()).not.toContain('Alt Pils');
    const checkbox = wrapper.find('input[type="checkbox"]');
    await checkbox.setValue(true);
    expect(wrapper.text()).toContain('Alt Pils');
    await wrapper.find('input[type="search"]').setValue('4711');
    expect(wrapper.text()).not.toContain('Alt Pils');
    expect(wrapper.text()).toContain('Granini Orange');
  });

  it('shows the generated label in the current language and an own label as typed', async () => {
    api();
    const { wrapper } = await mountTab('articles');
    await wrapper.find('input[type="checkbox"]').setValue(true);
    // Stored "6 × 1,0 l" is the generated German label: shown in English
    expect(wrapper.text()).toContain('6 × 1.0 l');
    expect(wrapper.text()).toContain('Kiste Alt');
  });

  it('converts litres typed with a comma to millilitres and previews the generated label', async () => {
    const { calls } = api();
    await mountTab('articles');
    await click('New article');
    await fill('Name', 'Pils Flasche');
    await fill('Supplier', 's2');
    await fill('Variety', 'v3');
    await fill('Volume', '0,33');
    await fill('Units per package', '24');
    expect(control<HTMLInputElement>('Package label').placeholder).toBe('24 × 0.33 l');
    await click('Create');
    expect(calls).toEqual([
      {
        method: 'POST',
        url: '/api/articles',
        body: { name: 'Pils Flasche', supplierId: 's2', varietyId: 'v3', supplierArticleNo: null, volumeMl: 330, unitsPerPackage: 24, packageLabel: null, active: true },
      },
    ]);
  });

  it('refuses a volume that is not a plain number of litres', async () => {
    const { calls } = api();
    await mountTab('articles');
    await click('New article');
    await fill('Name', 'Pils');
    await fill('Supplier', 's2');
    await fill('Variety', 'v3');
    await fill('Volume', '0,5 l');
    await click('Create');
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Enter litres with up to three decimals');
  });

  it('edits an article: the volume appears in litres and an own label stays', async () => {
    const { calls } = api();
    await mountTab('articles');
    await (document.querySelector('input[type="checkbox"]') as HTMLInputElement).click();
    await flushPromises();
    await clickLabelled('Edit Alt Pils');
    expect(control<HTMLInputElement>('Volume').value).toBe('0.5');
    expect(control<HTMLInputElement>('Package label').value).toBe('Kiste Alt');
    // Clearing the own label falls back to the generated one
    await fill('Package label', '');
    await click('Save');
    expect(calls[0]!.body).toMatchObject({ volumeMl: 500, packageLabel: null });
  });

  it('suggests deactivating when an article is in use', async () => {
    api({ 'DELETE /api/articles/a1': { status: 409, error: 'inUse' } });
    const { pinia } = await mountTab('articles');
    await clickLabelled('Delete Granini Orange');
    await click('Delete');
    expect(toasts(pinia)[0]).toContain('Set it to inactive instead.');
  });
});

describe('suppliers', () => {
  it('creates a supplier and sends empty optional fields as null', async () => {
    const { calls } = api();
    await mountTab('suppliers');
    await click('New supplier');
    await fill('Name', 'Neue Getränke GmbH');
    await fill('Email', 'info@neue.example');
    await click('Create');
    expect(calls).toEqual([
      { method: 'POST', url: '/api/suppliers', body: { name: 'Neue Getränke GmbH', contactPerson: null, phone: null, email: 'info@neue.example', address: null } },
    ]);
  });

  it('rejects an obviously wrong email before sending', async () => {
    const { calls } = api();
    await mountTab('suppliers');
    await click('New supplier');
    await fill('Name', 'X');
    await fill('Email', 'not-an-email');
    await click('Create');
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Enter a valid email address.');
  });

  it('shows contact details as a mail link', async () => {
    api();
    const { wrapper } = await mountTab('suppliers');
    expect(wrapper.find('a[href="mailto:muster@example.org"]').exists()).toBe(true);
  });
});

describe('roles', () => {
  it('shows a viewer everything without any way to change it', async () => {
    api();
    for (const tab of ['categories', 'varieties', 'articles', 'suppliers']) {
      const { wrapper } = await mountTab(tab, 'viewer');
      expect(wrapper.text()).toContain('You can look at everything here.');
      expect(wrapper.text()).toMatch(/Saft|Granini Orange|Getränke Muster/);
      expect(wrapper.findAll('button').map((b) => b.text())).not.toContain('New category');
      expect(wrapper.find('button[aria-label^="Edit"]').exists()).toBe(false);
      expect(wrapper.find('button[aria-label^="Delete"]').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('lets editors change but not delete', async () => {
    api();
    const { wrapper } = await mountTab('categories', 'editor');
    expect(wrapper.find('button[aria-label="Edit Saft"]').exists()).toBe(true);
    expect(wrapper.find('button[aria-label="Delete Saft"]').exists()).toBe(false);
  });
});

describe('tabs', () => {
  it('links the four sections and marks the current one', async () => {
    api();
    const { wrapper } = await mountTab('articles');
    const links = wrapper.findAll('nav a');
    expect(links.map((a) => a.text().replace(/\d+$/, ''))).toEqual(['Categories', 'Varieties', 'Articles', 'Suppliers']);
    expect(links[2]!.attributes('aria-current')).toBe('page');
  });
});
