import { defineComponent, h } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFormat } from '../src/composables/useFormat.js';
import { useClubStore } from '../src/stores/club.js';
import { mountWithApp, stubFetch } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

/** Mounts a component that exposes the composable and returns it */
async function formatter(locale: 'de' | 'en') {
  let format!: ReturnType<typeof useFormat>;
  const Probe = defineComponent({
    setup() {
      format = useFormat();
      return () => h('span');
    },
  });
  const app = await mountWithApp(Probe, { locale });
  return { format, ...app };
}

describe('useFormat', () => {
  it('formats volumes with one decimal and the locale decimal separator', async () => {
    expect((await formatter('de')).format.litres(36100)).toBe('36,1 l');
    expect((await formatter('en')).format.litres(36100)).toBe('36.1 l');
  });

  it('formats cents as euros', async () => {
    expect((await formatter('de')).format.money(1849).replace(/\s/g, ' ')).toBe('18,49 €');
    expect((await formatter('en')).format.money(123456)).toBe('€1,234.56');
    expect((await formatter('de')).format.euros(18.49).replace(/\s/g, ' ')).toBe('18,49 €');
  });

  it('formats calendar days without a time zone shift', async () => {
    expect((await formatter('de')).format.date('2026-12-11')).toBe('11.12.2026');
    expect((await formatter('en')).format.date('2026-12-11')).toBe('12/11/2026');
  });

  it('shows club-local date-times exactly as the API sent them', async () => {
    const { format } = await formatter('de');
    expect(format.localDateTime('2026-12-11T16:00')).toBe('11.12.2026, 16:00');
    expect(format.localDateTime('2026-07-01T00:05')).toBe('01.07.2026, 00:05');
  });

  it("shows instants in the club's time zone", async () => {
    stubFetch({ 'GET /api/club': { club: { id: 'c', timezone: 'Asia/Tokyo' } } });
    const { format, pinia } = await formatter('de');
    await useClubStore(pinia).ensure();
    // 15:30 UTC is 00:30 the next day in Tokyo
    expect(format.dateTime(new Date('2026-12-11T15:30:00Z'))).toBe('12.12.2026, 00:30');
  });

  it('counts packages, and bottles for articles sold singly, with plural forms', async () => {
    const de = (await formatter('de')).format;
    expect(de.packages(1, 20)).toBe('1 Kiste');
    expect(de.packages(4, 20)).toBe('4 Kisten');
    expect(de.packages(6, 1)).toBe('6 Flaschen');
    expect(de.packages(1, 1)).toBe('1 Flasche');
    expect((await formatter('en')).format.packages(4, 20)).toBe('4 crates');
  });

  it('labels packages with the domain helper in the current language', async () => {
    expect((await formatter('de')).format.packageLabel({ volumeMl: 500, unitsPerPackage: 20 })).toBe('20 × 0,5 l');
    expect((await formatter('en')).format.packageLabel({ volumeMl: 500, unitsPerPackage: 20 })).toBe('20 × 0.5 l');
    expect((await formatter('de')).format.packageLabel({ volumeMl: 750, unitsPerPackage: 1 })).toBe('0,75 l');
  });

  it('formats whole numbers and percentages', async () => {
    const { format } = await formatter('de');
    expect(format.integer(1234)).toBe('1.234');
    expect(format.percent(12.5).replace(/\s/g, ' ')).toBe('12,5 %');
  });
});
