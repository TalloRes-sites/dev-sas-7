// Data for the live preview. The TalloRes API returns everything site/ holds in a restaurant repo
// (contract: docs/preview.md). No Workers imports here, so the unit tests can use this file.
import { z } from 'zod';
import { applyTranslations, contentSchema, mapAssetUrls, restaurantSchema, translationsSchema, type Translations } from '../../src/lib/site-model';
import type { RestaurantData, SiteContent } from '../../src/lib/types';

/** An error the visitor and the app may see. Never put API responses or tokens in `message`. */
export class PreviewError extends Error {
  constructor(readonly status: number, message: string, readonly issues?: string[]) {
    super(message);
  }
}

export interface PreviewData {
  restaurant: RestaurantData;
  /** The saved draft, with absolute asset URLs. */
  content: SiteContent;
  translations: Translations;
  /** Asset folder of the restaurant on the CDN, ending in "/". In its repo these files are in site/assets/. */
  assetBase: string;
}

const responseSchema = z.object({
  restaurant: restaurantSchema,
  content: contentSchema,
  translations: translationsSchema.prefault({}),
  assetBase: z.url({ protocol: /^https?$/ }).refine((u) => u.endsWith('/') && !/[?#]/.test(u), 'assetBase must end with / and have no query or hash'),
});

const issueList = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);

// ---------- API ----------

export const CACHE_MS = 30_000;
export const CACHE_MAX = 100;
const API_TIMEOUT_MS = 10_000;

/** Plain data only: a Worker may not share promises or responses between requests. */
const cache = new Map<string, { at: number; data: PreviewData }>();
export const clearCache = () => cache.clear();

export interface FetchOptions {
  apiUrl: string;
  /** Draft renders only: skip the API call when this token got the data less than CACHE_MS ago. */
  allowCached?: boolean;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}

export async function fetchPreview(restaurantId: string | undefined, token: string | null, opts: FetchOptions): Promise<PreviewData> {
  if (!restaurantId || !/^[A-Za-z0-9_-]{1,64}$/.test(restaurantId)) throw new PreviewError(404, 'Restaurant not found');
  if (!token || !/^[\x21-\x7e]{1,4096}$/.test(token)) throw new PreviewError(401, 'The preview link is not valid');

  const now = opts.now ?? Date.now;
  // The token is part of the key, so data is only reused for the token the API accepted.
  const key = `${restaurantId}\n${token}`;
  const hit = cache.get(key);
  if (opts.allowCached && hit && now() - hit.at < CACHE_MS) return hit.data;
  cache.delete(key);

  // Wrapped: a Worker's fetch may not be called as a method of another object.
  const doFetch = opts.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  let body: unknown;
  try {
    const res = await doFetch(`${opts.apiUrl}/api/Restaurant/${restaurantId}/website/preview`, {
      headers: { Accept: 'application/json', 'X-Preview-Token': token },
      redirect: 'manual', // never send the token to another host
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) throw new PreviewError(res.status, 'The preview link has expired or is not valid');
    if (res.status === 404) throw new PreviewError(404, 'Website not found');
    if (res.status !== 200) throw new Error(`status ${res.status}`);
    body = await res.json();
  } catch (e) {
    if (e instanceof PreviewError) throw e;
    console.error(`Preview API call failed for ${restaurantId}: ${(e as Error).message}`);
    throw new PreviewError(502, 'The website data could not be loaded');
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    console.error(`Invalid preview data for ${restaurantId}:\n${issueList(parsed.error).join('\n')}`);
    throw new PreviewError(502, 'The website data is not valid');
  }
  const data = parsed.data as PreviewData;
  cache.set(key, { at: now(), data });
  // A Map keeps insertion order, so the first key is the oldest.
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return data;
}

// ---------- drafts ----------

export const MAX_DRAFT_BYTES = 256 * 1024;

/** JSON only: other sites cannot send that without a CORS preflight, and there are no CORS headers. */
export function checkDraftType(req: Request) {
  if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new PreviewError(415, 'The draft must be JSON');
}

async function readCapped(req: Request): Promise<string> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_DRAFT_BYTES) {
      await reader.cancel();
      throw new PreviewError(413, 'The draft is too large');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** The unsaved content in a POST body: `{ "content": SiteContent }`. */
export async function readDraft(req: Request): Promise<SiteContent> {
  const text = await readCapped(req);
  let body: { content?: unknown } | null;
  try {
    body = JSON.parse(text);
  } catch {
    throw new PreviewError(422, 'The draft is not valid JSON');
  }
  const parsed = contentSchema.safeParse(body?.content);
  if (!parsed.success) throw new PreviewError(422, 'The draft is not valid', issueList(parsed.error));
  return parsed.data as SiteContent;
}

// ---------- content ----------

/**
 * Content ready to render. The API has absolute asset URLs, but translations.json knows photos by their
 * path in the repo ("assets/<name>"). So: to repo paths, merge the translations, and back to CDN URLs.
 */
export function buildContent({ translations, assetBase }: Pick<PreviewData, 'translations' | 'assetBase'>, content: SiteContent): SiteContent {
  const repo = mapAssetUrls(content, (u) => (u.startsWith(assetBase) ? `assets/${u.slice(assetBase.length)}` : u));
  return mapAssetUrls(applyTranslations(repo, translations).content, (u) => (u.startsWith('assets/') ? assetBase + u.slice('assets/'.length) : u));
}
