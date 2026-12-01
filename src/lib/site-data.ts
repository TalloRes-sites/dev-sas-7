// Loads the data contract from site/ (see docs/data-contract.md):
//   restaurant.json   RestaurantData, written by TalloRes
//   content.json      SiteContent, written by the TalloRes website CMS
//   translations.json overlay maintained by the translator agent (never written by TalloRes)
// and returns content ready to render: overlay merged, required languages added, asset URLs resolved.
// Schemas, overlay merge and asset URLs are in site-model.ts.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { z } from 'zod';
import { applyTranslations, contentSchema, resolveAssets, restaurantSchema, translationsSchema, type TranslationIssue, type Translations } from './site-model';
import type { RestaurantData, SiteContent } from './types';

export * from './site-model';

// ---------- loader ----------

export interface SiteData {
  restaurant: RestaurantData;
  /** Content as rendered: overlay merged, all published languages, asset URLs resolved. */
  content: SiteContent;
  /** content.json exactly as TalloRes wrote it. */
  source: SiteContent;
  translations: Translations;
  issues: TranslationIssue[];
  dir: string;
}

function readJson<T>(file: string, schema: z.ZodType<T>, fallback?: T): T {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing ${file}. See docs/data-contract.md.`);
  }
  const parsed = schema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid ${file}:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const siteDir = () => resolve(process.env.SITE_DIR ?? 'site');

const cache = new Map<string, SiteData>();

export function loadSite(dir = siteDir()): SiteData {
  const hit = cache.get(dir);
  if (hit) return hit;
  const restaurant = readJson(join(dir, 'restaurant.json'), restaurantSchema) as RestaurantData;
  const source = readJson(join(dir, 'content.json'), contentSchema) as SiteContent;
  const translations = readJson(join(dir, 'translations.json'), translationsSchema, translationsSchema.parse({}));
  const { content, issues } = applyTranslations(source, translations);
  const data: SiteData = { restaurant, content: resolveAssets(content), source, translations, issues, dir };
  cache.set(dir, data);
  return data;
}
