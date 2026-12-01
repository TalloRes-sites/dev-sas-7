// src/templates/<id>/translations.json: must match the texts the template uses.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIELD_LIMITS, TEMPLATE_ORDER, TEMPLATES } from '../src/lib/catalog';
import { DAY_KEYS, defaultLabels, type Labels } from '../src/lib/labels';
import { REQUIRED_LANGS } from '../src/lib/site-model';
import { TEMPLATE_TRANSLATIONS } from '../src/lib/template-translations';
import type { FieldKey } from '../src/lib/types';

describe.each(TEMPLATE_ORDER)('template translations: %s', (id) => {
  const { fields, labels } = TEMPLATE_TRANSLATIONS[id];
  const site = readFileSync(`src/templates/${id}/Site.astro`, 'utf8');

  it('has exactly the fields the template uses', () => {
    const inTemplate = [...new Set([...site.matchAll(/\bt\('(\w+)'\)/g)].map((m) => m[1]))].sort();
    expect(Object.keys(fields).sort()).toEqual(inTemplate);
    expect(Object.keys(fields).sort()).toEqual([...TEMPLATES[id].fields].sort());
  });

  it('has every field in nl, en and fr, within its limit', () => {
    for (const [f, v] of Object.entries(fields)) {
      for (const l of REQUIRED_LANGS) {
        expect(v[l]?.trim(), `${f}.${l}`).toBeTruthy();
        expect(v[l]!.length, `${f}.${l}`).toBeLessThanOrEqual(FIELD_LIMITS[f as FieldKey]);
      }
    }
  });

  it('has the labels the template uses, the same as in labels.ts', () => {
    for (const [, k] of site.matchAll(/\bL\.(\w+)/g)) expect(Object.keys(labels)).toContain(k);
    expect(Object.keys(labels)).toEqual(expect.arrayContaining([...DAY_KEYS])); // opening hours, see ctx.ts
    for (const [k, v] of Object.entries(labels)) expect(v, k).toEqual(defaultLabels()[k as keyof Labels]);
  });
});
