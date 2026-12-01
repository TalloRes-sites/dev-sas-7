// Data contract: schema validation, published languages, missing translations, asset resolution.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentSchema, loadSite, missingTranslations, publishedLanguages, resolveAsset, restaurantSchema } from '../src/lib/site-data';
import type { FieldKey, Localized, SiteContent } from '../src/lib/types';
import { DEMO_RESTAURANT as R, demoContent } from './fixtures';

describe('widgetUrl', () => {
  const valid = (widgetUrl?: string) => restaurantSchema.safeParse({ ...R, widgetUrl }).success;
  it('is an optional http(s) URL without query or hash', () => {
    expect(valid()).toBe(true);
    expect(valid('http://localhost:5000/form/mph5cris9q7tx')).toBe(true);
    for (const bad of ['', 'widget.example.com', 'javascript:alert(1)', 'https://widget.example.com/form/abc?x=1']) expect(valid(bad)).toBe(false);
  });
});

describe('published languages', () => {
  it('always includes nl, en and fr, main language first', () => {
    expect(publishedLanguages({ languages: ['nl'] })).toEqual(['nl', 'en', 'fr']);
    expect(publishedLanguages({ languages: ['fr', 'de'] })).toEqual(['fr', 'de', 'nl', 'en']);
  });
});

describe('missing translations', () => {
  /** Every text and label filled in, in nl, en and fr. */
  function complete(): SiteContent {
    const all = (v: Localized): Localized => (v.nl ? { nl: v.nl, en: v.en ?? 'EN', fr: v.fr ?? 'FR' } : v);
    const c = demoContent();
    for (const f of Object.keys(c.fields) as FieldKey[]) c.fields[f] = all(c.fields[f]);
    for (const p of [c.heroPhoto!, c.aboutPhoto!, ...c.gallery]) p.alt = all(p.alt);
    for (const m of c.menus) Object.assign(m, { name: all(m.name), description: all(m.description) });
    c.seo = { title: all(c.seo.title), description: all(c.seo.description) };
    return c;
  }
  const paths = (c: SiteContent) => missingTranslations(c).map((i) => `${i.path} ${i.lang}`);

  it('reports nothing when content.json is complete', () => {
    expect(paths(complete())).toEqual([]);
  });

  it('covers fields, labels, photos, menus and SEO, with the text to translate', () => {
    const c = complete();
    c.fields.tagline = { nl: 'Seizoenskeuken', en: ' ', fr: 'De saison' };
    c.labels.reserve = { nl: 'Reserveren', en: 'Book' };
    delete c.labels.close;
    c.gallery[1].alt = { nl: 'Terras', en: 'Terrace' };
    c.menus[1].description = { nl: 'Dinsdag tot vrijdag', fr: 'Du mardi au vendredi' };
    c.seo.title = { nl: 'Titel', en: 'Title' };
    expect(paths(c).sort()).toEqual([
      'fields.tagline en', 'gallery.1.alt fr', 'labels.close en', 'labels.close fr', 'labels.close nl',
      'labels.reserve fr', 'menus.m2.description en', 'seo.title fr',
    ]);
    expect(missingTranslations(c)).toContainEqual({ path: 'fields.tagline', lang: 'en', source: 'Seizoenskeuken', limit: 70 });
  });

  it('checks extra languages too, but only the texts on the site', () => {
    const c = complete();
    c.languages = ['nl', 'de'];
    expect(paths(c)).toEqual(expect.arrayContaining(['fields.tagline de', 'labels.days de']));
    expect(paths(c).every((p) => p.endsWith(' de'))).toBe(true);
    expect(paths(c)).not.toContain('fields.contactTitle de'); // not in klassiek
    expect(paths(c)).not.toContain('labels.allHours de');
    expect(paths({ ...c, galleryOn: false }).some((p) => p.startsWith('gallery'))).toBe(false);
  });

  it('a field without main-language text is optional', () => {
    const c = complete();
    c.fields.chef = { en: 'Chef' };
    expect(paths(c)).toEqual([]);
  });
});

describe('labels in content.json', () => {
  const parse = (labels: unknown) => contentSchema.safeParse({ ...demoContent(), labels });

  it('are optional, and unknown labels are ignored', () => {
    const { labels: _, ...rest } = demoContent();
    expect(contentSchema.parse(rest).labels).toEqual({});
    expect(parse({ reserve: { nl: 'Boek' }, unknown: 1 }).data?.labels).toEqual({ reserve: { nl: 'Boek' } });
  });

  it('are one text per language, or seven for days', () => {
    expect(parse({ days: { nl: ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'] } }).success).toBe(true);
    for (const bad of [{ days: { nl: ['ma'] } }, { days: { nl: 'ma' } }, { reserve: { nl: ['a'] } }, { reserve: 'Boek' }]) expect(parse(bad).success).toBe(false);
  });
});

describe('assets', () => {
  it('resolves relative asset paths to /assets/, leaves URLs alone', () => {
    expect(resolveAsset('assets/hero.jpg')).toBe('/assets/hero.jpg');
    expect(resolveAsset('./assets/menu.pdf')).toBe('/assets/menu.pdf');
    expect(resolveAsset('https://cdn.example.com/a.jpg')).toBe('https://cdn.example.com/a.jpg');
    expect(resolveAsset('data:image/png;base64,xx')).toBe('data:image/png;base64,xx');
  });
});

describe('loadSite', () => {
  const site = (restaurant: unknown, content: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'restosite-'));
    writeFileSync(join(dir, 'restaurant.json'), JSON.stringify(restaurant));
    writeFileSync(join(dir, 'content.json'), JSON.stringify(content));
    return dir;
  };

  it('loads a valid site, and ignores translations.json', () => {
    const c = demoContent();
    c.heroPhoto = { url: 'assets/hero.jpg', alt: { nl: 'Zaal' } };
    const dir = site(R, c);
    writeFileSync(join(dir, 'translations.json'), 'not read');
    const data = loadSite(dir);
    expect(data.content.languages).toEqual(['nl', 'en', 'fr']);
    expect(data.content.heroPhoto?.url).toBe('/assets/hero.jpg');
    expect(data.source.languages).toEqual(['nl']);
  });

  it('rejects invalid TalloRes data with the failing path', () => {
    expect(() => loadSite(site({ ...R, siteUrl: 'https://x.be/', hours: [{ day: 9, ranges: [['12', '14:00']] }] }, demoContent())))
      .toThrow(/siteUrl[\s\S]*hours\.0\.day|hours\.0\.day[\s\S]*siteUrl/);
  });
});
