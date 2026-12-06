/// <reference types="node" />
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module without type declarations
import { checkCatalogs, checkKeyUsage, checkVueFile, runChecks } from '../scripts/check.mjs';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'i18n-check-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(relative: string, content: string) {
  const file = path.join(dir, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

function catalogs(de: Record<string, unknown>, en: Record<string, unknown>) {
  write('locales/de/ns.json', JSON.stringify(de));
  write('locales/en/ns.json', JSON.stringify(en));
  return path.join(dir, 'locales');
}

const problems = (result: { errors: string[] }) => result.errors.join('\n');

describe('catalog checks', () => {
  it('passes for matching catalogs', () => {
    expect(checkCatalogs(catalogs({ a: { b: 'Hallo {name}', c: '{count} Kiste | {count} Kisten' } }, { a: { b: 'Hello {name}', c: '{count} crate | {count} crates' } })).errors).toEqual([]);
  });

  it('reports keys that exist in one locale only, in both directions', () => {
    const result = checkCatalogs(catalogs({ a: 'x', onlyDe: 'y' }, { a: 'x', onlyEn: 'z' }));
    expect(problems(result)).toContain('"ns.onlyDe" exists in de but not in en');
    expect(problems(result)).toContain('"ns.onlyEn" exists in en but not in de');
  });

  it('reports a namespace file missing in one locale', () => {
    write('locales/de/extra.json', '{}');
    expect(problems(checkCatalogs(catalogs({ a: 'x' }, { a: 'x' })))).toContain('"extra" exists in de but not in en');
  });

  it('reports different placeholders and plural form counts', () => {
    const result = checkCatalogs(catalogs({ a: 'Hallo {name}', p: '{count} Kiste | {count} Kisten' }, { a: 'Hello {user}', p: 'no crate | {count} crate | {count} crates' }));
    expect(problems(result)).toMatch(/\[placeholders\] "ns\.a"/);
    expect(problems(result)).toMatch(/\[plural\] "ns\.p": 2 form\(s\) in de vs. 3 in en/);
  });

  it('reports empty values, non-strings and invalid braces', () => {
    const result = checkCatalogs(catalogs({ a: ' ', b: 3, c: 'Hallo {name' }, { a: ' ', b: 3, c: 'Hello {name' }));
    expect(problems(result)).toContain('[empty] de: "ns.a"');
    expect(problems(result)).toContain('"ns.b" must be a string');
    expect(problems(result)).toContain('"ns.c" has an unbalanced');
  });
});

describe('hardcoded UI strings in .vue files', () => {
  const vue = (template: string) => write('Comp.vue', `<script setup lang="ts"></script>\n<template>\n${template}\n</template>\n`);

  it('flags template text and static text attributes', () => {
    const found = checkVueFile(vue('  <div title="Hello"><p>Save</p><input placeholder="Name" aria-label="Search" /><img alt="Logo" /></div>')).join('\n');
    for (const word of ['text "Save"', 'title="Hello"', 'placeholder="Name"', 'aria-label="Search"', 'alt="Logo"']) expect(found).toContain(word);
  });

  it('accepts interpolations, bound attributes, punctuation and symbols', () => {
    expect(checkVueFile(vue('  <p :title="t(\'a.b\')">{{ t("a.b") }}</p><span>×</span><span> → 12 · </span><span>(1/2)</span>'))).toEqual([]);
  });

  it('honours an i18n-ignore comment on the previous line', () => {
    expect(checkVueFile(vue('  <!-- i18n-ignore -->\n  <p>kB</p>'))).toEqual([]);
    expect(checkVueFile(vue('  <!-- i18n-ignore -->\n  <p>fine</p>\n  <p>not fine</p>'))).toHaveLength(1);
  });

  it('reports the line of the offending text', () => {
    expect(checkVueFile(vue('  <div>\n    <p>Hello</p>\n  </div>'))[0]).toContain('Comp.vue:4');
  });
});

describe('key usage', () => {
  let loaded: unknown;
  beforeEach(() => {
    loaded = checkCatalogs(catalogs({ a: { b: 'x' } }, { a: { b: 'x' } })).catalogs;
  });

  it('accepts existing literal keys in t() and $t() calls and ignores dynamic ones', () => {
    write('src/ok.ts', "t('ns.a.b'); $t(\"ns.a.b\"); t(`ns.a.${x}`); t(key); format('ns.nope')");
    expect(checkKeyUsage([path.join(dir, 'src')], loaded)).toEqual([]);
  });

  it('flags unknown keys, including namespaces used as messages', () => {
    write('src/bad.ts', "const x = t('ns.a.missing');\nconst y = t('ns.a');");
    const found = checkKeyUsage([path.join(dir, 'src')], loaded);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("bad.ts:1: t('ns.a.missing')");
  });

  it('skips test files', () => {
    write('src/x.test.ts', "t('ns.nope')");
    expect(checkKeyUsage([path.join(dir, 'src')], loaded)).toEqual([]);
  });
});

describe('runChecks', () => {
  it('combines all checks', () => {
    const localesDir = catalogs({ a: 'x' }, { a: 'y' });
    write('web/App.vue', '<template><p>Hardcoded</p></template>');
    const errors = runChecks({ localesDir, srcDirs: [path.join(dir, 'web')], vueDirs: [path.join(dir, 'web')] });
    expect(errors).toHaveLength(1);
  });
});
