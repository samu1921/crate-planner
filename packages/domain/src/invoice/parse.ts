import type { ParsedPackage } from '../types.js';

// Patterns run on lower-cased text with "×" already folded to "x". Lookbehinds keep them from starting inside a
// word or number ("pils20 x" is not a hint). `(?![a-z])` ends a unit without requiring a word boundary ("0,33l").
const UNIT = '(ml|ltr|liter|l)';
const PACKAGE_RE = new RegExp(`(?<![a-z0-9])(\\d+)\\s*x\\s*(\\d+(?:[.,]\\d+)?)\\s*${UNIT}?(?![a-z])`);
const PACKAGE_RE_G = new RegExp(PACKAGE_RE.source, 'g');
const SINGLE_RE = new RegExp(`(?<![a-z0-9.,])(\\d+(?:[.,]\\d+)?)\\s*${UNIT}(?![a-z])`);
const SINGLE_RE_G = new RegExp(SINGLE_RE.source, 'g');
const BARE_DECIMAL_RE_G = /(?<![a-z0-9])\d+[.,]\d+(?![a-z0-9])/g;

// Substring on purpose: German compounds (Kastenpfand, Leergutrücknahme, Pfandrückgabe) are the normal spelling.
const DEPOSIT_RE = /pfand|leergut|deposit/;

function foldInput(text: string): string {
  return text.toLowerCase().replace(/×/g, 'x');
}

/** Volume in ml. Without a unit, values from 20 up are read as ml ("24 x 330"), smaller ones as litres ("12x1,0"). */
function toMl(value: string, unit: string | undefined): number {
  const n = Number.parseFloat(value.replace(',', '.'));
  const asMl = unit === 'ml' || (unit === undefined && n >= 20);
  return Math.round(asMl ? n : n * 1000);
}

function detectContainer(text: string): ParsedPackage['container'] {
  if (/(?<![a-z])pet(?![a-z])/.test(text)) return 'pet';
  if (/(?<![a-z])glas(?:flasche)?(?![a-z])|(?<![a-z])glass(?![a-z])/.test(text)) return 'glass';
  if (/(?<![a-z])(?:dose|dosen|can)(?![a-z])/.test(text)) return 'can';
  return null;
}

export function parsePackageHint(text: string): ParsedPackage {
  const t = foldInput(text);
  const container = detectContainer(t);

  const pack = PACKAGE_RE.exec(t);
  if (pack) {
    const units = Number.parseInt(pack[1]!, 10);
    const volumeMl = toMl(pack[2]!, pack[3]);
    if (units > 0 && volumeMl > 0) return { kind: 'package', unitsPerPackage: units, volumeMl, container };
  }

  const single = SINGLE_RE.exec(t);
  if (single) {
    const volumeMl = toMl(single[1]!, single[2]);
    if (volumeMl > 0) return { kind: 'single', unitsPerPackage: null, volumeMl, container };
  }

  return { kind: 'unknown', unitsPerPackage: null, volumeMl: null, container };
}

/**
 * Decimal amount as printed → integer cents, half-up (half away from zero for negatives). Going through a fixed
 * 8-digit decimal string instead of `amount * 100` keeps 1.005 → 101 and 0.1 + 0.2 → 30 despite binary float noise.
 */
export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) throw new RangeError('amount must be finite');
  const [whole = '0', fraction = ''] = Math.abs(amount).toFixed(8).split('.');
  let cents = Number.parseInt(whole, 10) * 100 + Number.parseInt(fraction.slice(0, 2), 10);
  if (fraction.charCodeAt(2) >= 53 /* '5' */) cents += 1;
  return amount < 0 ? -cents || 0 : cents;
}

export function isDepositLine(line: { description: string }): boolean {
  return DEPOSIT_RE.test(line.description.toLowerCase());
}

export function normalizeArticleName(description: string): string {
  return foldInput(description)
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(PACKAGE_RE_G, ' ')
    .replace(SINGLE_RE_G, ' ')
    .replace(BARE_DECIMAL_RE_G, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
