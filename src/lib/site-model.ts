// The data contract without file access: schemas, published languages, missing translations and asset URLs.
// Shared by the static build (site-data.ts, reads site/) and the preview Worker (preview/, reads the TalloRes API),
// so nothing here may import node:fs.
import { z } from 'zod';
import { FIELD_LIMITS, LANGUAGES, PDF_DESCRIPTION_LIMIT, PDF_NAME_LIMIT, PHOTO_ALT_LIMIT, TEMPLATE_ORDER } from './catalog';
import { photosInUse } from './content';
import { hasLabel, LABEL_KEYS } from './labels';
import { TEMPLATE_TRANSLATIONS } from './template-translations';
import type { FieldKey, Lang, Localized, Photo, SiteContent } from './types';

/** Every site is published in at least these languages. content.json must have the texts for all of them. */
export const REQUIRED_LANGS: Lang[] = ['nl', 'en', 'fr'];

// ---------- schemas (mirror types.ts) ----------

const lang = z.enum(LANGUAGES.map((l) => l.code) as [Lang, ...Lang[]]);
const localizedSchema = z.partialRecord(lang, z.string());
const time = z.string().regex(/^\d{2}:\d{2}$/, 'expected HH:MM');
const fieldKey = z.enum(Object.keys(FIELD_LIMITS) as [FieldKey, ...FieldKey[]]);
/** Like the top level, unknown labels are ignored. */
const labelsSchema = z.object(Object.fromEntries(LABEL_KEYS.map((k) =>
  [k, (k === 'days' ? z.partialRecord(lang, z.array(z.string()).length(7)) : localizedSchema).optional()])));
const photo = z.object({ url: z.string().min(1), alt: localizedSchema });

export const restaurantSchema = z.object({
  name: z.string().min(1),
  cuisine: z.string().optional(),
  address: z.object({ street: z.string(), postalCode: z.string(), city: z.string(), country: z.string() }),
  geo: z.object({ lat: z.number(), lng: z.number() }).optional(),
  phone: z.string(),
  email: z.string(),
  hours: z.array(z.object({ day: z.number().int().min(0).max(6), ranges: z.array(z.tuple([time, time])) })),
  closures: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD') })),
  company: z.object({ name: z.string(), enterpriseNumber: z.string() }),
  widgetFormId: z.string().min(1),
  widgetUrl: z.url({ protocol: /^https?$/ }).refine((u) => !/[?#]/.test(u), 'widgetUrl must not have a query or hash').optional(),
  vouchers: z.object({ enabled: z.boolean(), url: z.string().optional() }),
  maxOnlinePartySize: z.number().int().positive().optional(),
  siteUrl: z.url().refine((u) => !u.endsWith('/'), 'siteUrl must not end with /'),
});

export const contentSchema = z.object({
  template: z.enum(TEMPLATE_ORDER as [string, ...string[]]),
  palette: z.string(),
  languages: z.array(lang).min(1),
  fields: z.partialRecord(fieldKey, localizedSchema),
  labels: labelsSchema.default({}),
  edited: z.array(fieldKey),
  logoUrl: z.string().optional(),
  heroPhoto: photo.optional(),
  aboutPhoto: photo.optional(),
  gallery: z.array(photo),
  galleryOn: z.boolean(),
  vouchersOn: z.boolean(),
  menus: z.array(z.object({ id: z.string(), url: z.string(), uploadedAt: z.string(), name: localizedSchema, description: localizedSchema })),
  socials: z.object({ instagram: z.string().optional(), facebook: z.string().optional() }),
  seo: z.object({ title: localizedSchema, description: localizedSchema }),
});

// ---------- languages ----------

/** Published languages: the restaurant's own (main first) plus every required language. */
export const publishedLanguages = (c: Pick<SiteContent, 'languages'>, required = REQUIRED_LANGS): Lang[] =>
  [...c.languages, ...required.filter((l) => !c.languages.includes(l))];

/** Content as rendered: with every published language. Missing texts fall back when rendering. */
export const withPublishedLanguages = (c: SiteContent): SiteContent => ({ ...c, languages: publishedLanguages(c) });

export interface TranslationIssue {
  /** Text in content.json, e.g. "fields.tagline", "labels.reserve", "gallery.0.alt", "menus.m1.name" (by id), "seo.title". */
  path: string;
  lang: Lang;
  /** Main-language text to translate. Empty when the main language is missing too (labels only). */
  source: string;
  /** Character limit for the translated text, when the field has one. */
  limit?: number;
}

/**
 * Texts of the selected template that content.json does not have in every published language. A text
 * without a main language is optional and not on the site, so it needs no translations. Labels are
 * always needed, in every language.
 */
export function missingTranslations(c: SiteContent): TranslationIssue[] {
  const languages = publishedLanguages(c);
  const main = languages[0];
  const template = TEMPLATE_TRANSLATIONS[c.template];
  const issues: TranslationIssue[] = [];
  const check = (path: string, v: Localized | undefined, limit?: number) => {
    const source = (v?.[main] ?? '').trim();
    if (!source) return;
    for (const l of languages) if (!v?.[l]?.trim()) issues.push({ path, lang: l, source, limit });
  };
  for (const f of Object.keys(template.fields) as FieldKey[]) check(`fields.${f}`, c.fields[f], FIELD_LIMITS[f]);
  for (const k of LABEL_KEYS.filter((key) => key in template.labels)) {
    const source = hasLabel(c.labels, k, main) ? [c.labels[k]![main]!].flat().join(', ') : '';
    for (const l of languages) if (!hasLabel(c.labels, k, l)) issues.push({ path: `labels.${k}`, lang: l, source });
  }
  const inUse = new Set<Photo>(photosInUse(c).map((p) => p.photo));
  const photo = (path: string, p?: Photo) => { if (p && inUse.has(p)) check(`${path}.alt`, p.alt, PHOTO_ALT_LIMIT); };
  photo('heroPhoto', c.heroPhoto);
  photo('aboutPhoto', c.aboutPhoto);
  c.gallery.forEach((p, i) => photo(`gallery.${i}`, p));
  for (const m of c.menus) {
    check(`menus.${m.id}.name`, m.name, PDF_NAME_LIMIT);
    check(`menus.${m.id}.description`, m.description, PDF_DESCRIPTION_LIMIT);
  }
  check('seo.title', c.seo.title);
  check('seo.description', c.seo.description);
  return issues;
}

// ---------- assets ----------

/**
 * content.json may reference files in site/assets with a relative path ("assets/hero.jpg").
 * Those are served from /assets/ on the site. Absolute and data: URLs pass through.
 */
export const resolveAsset = (url: string) => (/^(https?:|data:|\/)/.test(url) ? url : '/' + url.replace(/^\.?\//, ''));

/** Applies `fn` to every asset URL in the content: logo, photos and menu PDFs. */
export function mapAssetUrls(c: SiteContent, fn: (url: string) => string): SiteContent {
  const ph = (p?: Photo) => p && { ...p, url: fn(p.url) };
  return {
    ...c,
    logoUrl: c.logoUrl ? fn(c.logoUrl) : undefined,
    heroPhoto: ph(c.heroPhoto),
    aboutPhoto: ph(c.aboutPhoto),
    gallery: c.gallery.map((p) => ph(p)!),
    menus: c.menus.map((x) => ({ ...x, url: fn(x.url) })),
  };
}

export const resolveAssets = (c: SiteContent): SiteContent => mapAssetUrls(c, resolveAsset);
