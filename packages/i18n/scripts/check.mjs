#!/usr/bin/env node
/**
 * Catalog checks (docs/plan/i18n.md), run by `npm test` in this package:
 *  1. same keys in every locale (per namespace file, deep)
 *  2. same {placeholders} and same plural form count per key
 *  3. no empty values
 *  4. no hardcoded UI strings in .vue templates (apps/web/src)
 *  5. every literal t('a.b') / $t('a.b') key exists (apps/web/src, apps/server/src)
 *
 * Usage: node scripts/check.mjs [--locales <dir>] [--src <dir>]...   (defaults: this package and the two apps)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '@vue/compiler-sfc';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

const LOCALES = ['de', 'en'];
const TEXT_ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label']);
const IGNORE_MARKER = '<!-- i18n-ignore -->';
// Stands in for an empty namespace file so a file missing in one locale is still reported.
const EMPTY_NAMESPACE = Symbol('empty namespace');
const PLACEHOLDER = /\{\s*([A-Za-z_]\w*)\s*\}/g;

function listFiles(dir, extensions) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') out.push(...listFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

function flatten(value, prefix = '', out = new Map()) {
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) flatten(child, full, out);
    else out.set(full, child);
  }
  return out;
}

/** Loads `locales/<locale>/<namespace>.json` into one flat map keyed `namespace.path`. */
function loadCatalogs(localesDir, errors) {
  const catalogs = {};
  for (const locale of LOCALES) {
    const dir = path.join(localesDir, locale);
    const flat = new Map();
    let files = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    } catch {
      errors.push(`[keys] missing locale directory: ${dir}`);
    }
    for (const file of files) {
      const namespace = file.slice(0, -'.json'.length);
      try {
        const json = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
        flatten(json, namespace, flat);
        if (Object.keys(json).length === 0) flat.set(namespace, EMPTY_NAMESPACE);
      } catch (error) {
        errors.push(`[syntax] ${locale}/${file}: ${error.message}`);
      }
    }
    catalogs[locale] = flat;
  }
  return catalogs;
}

export function checkCatalogs(localesDir) {
  const errors = [];
  const catalogs = loadCatalogs(localesDir, errors);
  const isMarker = (value) => value === EMPTY_NAMESPACE;
  const [first, ...others] = LOCALES;
  const reference = catalogs[first];

  for (const other of others) {
    const mine = catalogs[other];
    for (const key of reference.keys()) if (!mine.has(key)) errors.push(`[keys] "${key}" exists in ${first} but not in ${other}`);
    for (const key of mine.keys()) if (!reference.has(key)) errors.push(`[keys] "${key}" exists in ${other} but not in ${first}`);
  }

  for (const locale of LOCALES) {
    for (const [key, value] of catalogs[locale]) {
      if (isMarker(value)) continue;
      if (typeof value !== 'string') {
        errors.push(`[value] ${locale}: "${key}" must be a string`);
        continue;
      }
      if (value.trim() === '') errors.push(`[empty] ${locale}: "${key}" is empty`);
      if (/@[:.]/.test(value)) errors.push(`[syntax] ${locale}: "${key}" uses a linked message, which is not supported`);
      const stripped = value.replace(PLACEHOLDER, '');
      if (/[{}]/.test(stripped)) errors.push(`[syntax] ${locale}: "${key}" has an unbalanced or invalid {placeholder}`);
    }
  }

  for (const [key, value] of reference) {
    if (isMarker(value) || typeof value !== 'string') continue;
    for (const other of others) {
      const translated = catalogs[other].get(key);
      if (typeof translated !== 'string') continue;
      const a = new Set([...value.matchAll(PLACEHOLDER)].map((m) => m[1]));
      const b = new Set([...translated.matchAll(PLACEHOLDER)].map((m) => m[1]));
      if ([...a].sort().join() !== [...b].sort().join()) {
        errors.push(`[placeholders] "${key}": {${[...a].join(', ')}} in ${first} vs. {${[...b].join(', ')}} in ${other}`);
      }
      const formsA = value.split('|').length;
      const formsB = translated.split('|').length;
      if (formsA !== formsB) errors.push(`[plural] "${key}": ${formsA} form(s) in ${first} vs. ${formsB} in ${other}`);
    }
  }
  return { errors, catalogs };
}

// --- Check 4: hardcoded strings in .vue templates ------------------------------------------------------------------

const HAS_LETTER = /\p{L}/u;

function lineOf(source, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

export function checkVueFile(file) {
  const source = readFileSync(file, 'utf8');
  const { descriptor, errors: parseErrors } = parse(source, { filename: file });
  const found = [];
  if (parseErrors.length > 0) return [`[vue] ${file}: ${parseErrors[0].message}`];
  const ast = descriptor.template?.ast;
  if (!ast) return found;
  const lines = source.split('\n');

  const report = (offset, what) => {
    const line = lineOf(source, offset);
    if ((lines[line - 2] ?? '').includes(IGNORE_MARKER)) return;
    found.push(`[hardcoded] ${path.relative(repoRoot, file)}:${line}: ${what}`);
  };

  const walk = (node) => {
    // 2 = TEXT, 1 = ELEMENT; interpolations ({{ }}) are their own node type and never reach the TEXT branch
    if (node.type === 2 && HAS_LETTER.test(node.content)) {
      const lead = node.content.length - node.content.trimStart().length;
      report(node.loc.start.offset + lead, `text "${node.content.trim()}"`);
    }
    if (node.type === 1) {
      for (const prop of node.props) {
        // 6 = ATTRIBUTE (static); bound attributes (:title) are type 7
        if (prop.type === 6 && TEXT_ATTRIBUTES.has(prop.name) && prop.value && HAS_LETTER.test(prop.value.content)) {
          report(prop.loc.start.offset, `attribute ${prop.name}="${prop.value.content}"`);
        }
      }
    }
    for (const child of node.children ?? []) if (typeof child === 'object') walk(child);
  };
  walk(ast);
  return found;
}

// --- Check 5: literal keys exist -------------------------------------------------------------------------------------

const KEY_CALL = /(?<![\w$])\$?t\(\s*(['"])([A-Za-z][\w.]*)\1/g;

export function checkKeyUsage(srcDirs, catalogs) {
  const errors = [];
  const known = catalogs[LOCALES[0]];
  for (const dir of srcDirs) {
    for (const file of listFiles(dir, ['.vue', '.ts'])) {
      if (/\.(test|spec)\.ts$/.test(file) || file.endsWith('.d.ts')) continue;
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(KEY_CALL)) {
        const key = match[2];
        if (typeof known.get(key) !== 'string') {
          errors.push(`[unknown-key] ${path.relative(repoRoot, file)}:${lineOf(source, match.index)}: t('${key}') does not exist`);
        }
      }
    }
  }
  return errors;
}

export function runChecks({ localesDir, srcDirs, vueDirs }) {
  const { errors, catalogs } = checkCatalogs(localesDir);
  for (const dir of vueDirs) for (const file of listFiles(dir, ['.vue'])) errors.push(...checkVueFile(file));
  errors.push(...checkKeyUsage(srcDirs, catalogs));
  return errors;
}

function main(argv) {
  let localesDir = path.resolve(here, '../locales');
  const srcDirs = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--locales') localesDir = path.resolve(argv[++i]);
    else if (argv[i] === '--src') srcDirs.push(path.resolve(argv[++i]));
    else {
      console.error(`Unknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }
  const sources = srcDirs.length > 0 ? srcDirs : [path.join(repoRoot, 'apps/web/src'), path.join(repoRoot, 'apps/server/src')].filter(exists);
  // Hardcoded strings only matter in the UI; with explicit --src every directory is scanned for both checks.
  const vueDirs = srcDirs.length > 0 ? srcDirs : sources.filter((d) => d.includes(`${path.sep}web${path.sep}`));
  const errors = runChecks({ localesDir, srcDirs: sources, vueDirs });
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    console.error(`\ni18n check failed: ${errors.length} problem(s).`);
    process.exit(1);
  }
  console.log('i18n check passed.');
}

function exists(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
