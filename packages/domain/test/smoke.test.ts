import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, EDITION_STATUSES, LOCALES, ROLES } from '../src/index.js';

// Placeholder until Phase 2 adds the domain logic: guards the constants the other packages rely on.
describe('shared constants', () => {
  it('has German as the default locale and both locales listed', () => {
    expect(LOCALES).toEqual(['de', 'en']);
    expect(DEFAULT_LOCALE).toBe('de');
  });

  it('lists the roles and edition statuses in their documented order', () => {
    expect(ROLES).toEqual(['admin', 'editor', 'viewer']);
    expect(EDITION_STATUSES).toEqual(['draft', 'ordered', 'delivered', 'settled']);
  });
});
