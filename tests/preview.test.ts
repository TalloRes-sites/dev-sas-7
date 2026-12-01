// Live preview: API calls, cache, drafts, and the URLs that differ from the live site.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { previewCtx } from '../preview/lib/ctx';
import { CACHE_MAX, CACHE_MS, checkDraftType, clearCache, fetchPreview, MAX_DRAFT_BYTES, PreviewError, readDraft, type PreviewData } from '../preview/lib/data';
import { DEMO_RESTAURANT as R, demoContent } from './fixtures';

const assetBase = 'https://cdn.example.com/websites/r1/';

function previewData(): PreviewData {
  const content = demoContent();
  content.heroPhoto = { url: `${assetBase}hero.webp`, alt: { nl: 'Zaal', en: 'Dining room' } };
  content.menus[0].url = `${assetBase}menu.pdf`;
  return { restaurant: R, content, assetBase };
}

const ok = (body: unknown = previewData()) => Response.json(body);
const status = async (p: Promise<unknown>) => {
  const e = await p.then(() => undefined, (err) => err);
  expect(e).toBeInstanceOf(PreviewError);
  return (e as PreviewError).status;
};

beforeEach(() => {
  clearCache();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('fetchPreview', () => {
  const apiUrl = 'https://api.example.com';

  it('sends the token in a header, never in the URL, and does not follow redirects', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => ok());
    const data = await fetchPreview('r1', 'secret', { apiUrl, fetch });
    expect(data.restaurant.name).toBe(R.name);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.com/api/Restaurant/r1/website/preview');
    expect(init.headers).toMatchObject({ 'X-Preview-Token': 'secret' });
    expect(init.redirect).toBe('manual');
  });

  it('refuses bad ids and tokens without calling the API', async () => {
    const fetch = vi.fn(async () => ok());
    for (const id of [undefined, '', '..', 'a/b', 'a.b', 'a?b', 'x'.repeat(65)]) expect(await status(fetchPreview(id, 't', { apiUrl, fetch }))).toBe(404);
    for (const token of [null, '', 'a b', 'a\nb', 'é', 'x'.repeat(4097)]) expect(await status(fetchPreview('r1', token, { apiUrl, fetch }))).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([[401, 401], [403, 403], [404, 404], [302, 502], [400, 502], [500, 502]])('API status %i becomes %i', async (from, to) => {
    const fetch = async () => new Response('secret detail', { status: from });
    const e: PreviewError = await fetchPreview('r1', 't', { apiUrl, fetch }).catch((err) => err);
    expect(e.status).toBe(to);
    expect(e.message).not.toContain('secret');
  });

  it('network errors and invalid data become 502, without details', async () => {
    expect(await status(fetchPreview('r1', 't', { apiUrl, fetch: async () => { throw new Error('down'); } }))).toBe(502);
    expect(await status(fetchPreview('r1', 't', { apiUrl, fetch: async () => new Response('<html>') }))).toBe(502);
    for (const bad of [null, {}, { ...previewData(), restaurant: {} }, { ...previewData(), assetBase: 'https://cdn.example.com/r1' }, { ...previewData(), assetBase: 'javascript:/' }]) {
      const e: PreviewError = await fetchPreview('r1', 't', { apiUrl, fetch: async () => ok(bad) }).catch((err) => err);
      expect(e.status).toBe(502);
      expect(e.issues).toBeUndefined();
    }
  });

  it('ignores translations from an API that still sends them', async () => {
    const body = { ...previewData(), translations: { fields: { tagline: { en: 'Not used' } } } };
    expect(await fetchPreview('r1', 't', { apiUrl, fetch: async () => ok(body) })).not.toHaveProperty('translations');
  });

  describe('cache', () => {
    let time = 0;
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => ok());
    const get = (id: string, token: string, allowCached = true) => fetchPreview(id, token, { apiUrl, fetch, allowCached, now: () => time });
    beforeEach(() => { time = 1000; fetch.mockClear(); });

    it('drafts reuse data until it expires; page loads never do, but they refresh it', async () => {
      await get('r1', 'a', false);
      await get('r1', 'a');
      expect(fetch).toHaveBeenCalledTimes(1);
      time += CACHE_MS - 1;
      await get('r1', 'a', false);
      expect(fetch).toHaveBeenCalledTimes(2);
      time += CACHE_MS - 1;
      await get('r1', 'a');
      expect(fetch).toHaveBeenCalledTimes(2);
      time += 1;
      await get('r1', 'a');
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('is never shared between tokens or restaurants', async () => {
      await get('r1', 'a');
      await get('r1', 'b');
      await get('r2', 'a');
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('a refused token is forgotten at once', async () => {
      await get('r1', 'a');
      fetch.mockImplementationOnce(async () => new Response(null, { status: 401 }));
      expect(await status(get('r1', 'a', false))).toBe(401);
      fetch.mockImplementationOnce(async () => new Response(null, { status: 401 }));
      expect(await status(get('r1', 'a'))).toBe(401);
    });

    it('drops the oldest entry when full', async () => {
      for (let i = 0; i <= CACHE_MAX; i++) await get('r1', `t${i}`);
      fetch.mockClear();
      await get('r1', 't1');
      expect(fetch).not.toHaveBeenCalled();
      await get('r1', 't0');
      expect(fetch).toHaveBeenCalledOnce();
    });
  });
});

describe('drafts', () => {
  const post = (body: string, type = 'application/json') => new Request('https://x.test/', { method: 'POST', headers: { 'Content-Type': type }, body });
  const error = (p: Promise<unknown>): Promise<PreviewError> => p.then(() => { throw new Error('expected an error'); }, (e) => e);

  it('only accepts JSON', () => {
    expect(() => checkDraftType(post('{}', 'application/json; charset=utf-8'))).not.toThrow();
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json']) expect(() => checkDraftType(post('{}', type))).toThrow(PreviewError);
  });

  it('returns valid content, and the failing paths otherwise', async () => {
    expect((await readDraft(post(JSON.stringify({ content: demoContent('bold') })))).template).toBe('bold');
    const e = await error(readDraft(post(JSON.stringify({ content: { ...demoContent(), template: 'nope' } }))));
    expect(e.status).toBe(422);
    expect(e.issues).toEqual([expect.stringMatching(/^template: /)]);
    for (const bad of ['', '{', 'null', '[]', '{}']) expect((await error(readDraft(post(bad)))).status).toBe(422);
  });

  it('limits the size in bytes, not characters', async () => {
    expect((await error(readDraft(post('é'.repeat(MAX_DRAFT_BYTES / 2 + 1))))).status).toBe(413);
    expect((await error(readDraft(post('x'.repeat(MAX_DRAFT_BYTES))))).status).toBe(422);
  });
});

describe('content and URLs', () => {
  it('keeps the CDN URLs and texts, and adds the required languages', () => {
    const { c } = previewCtx('r1', previewData(), 'en');
    expect(c.heroPhoto).toEqual({ url: `${assetBase}hero.webp`, alt: { nl: 'Zaal', en: 'Dining room' } });
    expect(c.menus[0].url).toBe(`${assetBase}menu.pdf`);
    expect(c.languages).toEqual(['nl', 'en', 'fr']);
  });

  it('uses the labels from the saved content or the draft', async () => {
    const data = previewData();
    data.content.labels.reserve = { nl: 'Boek', en: 'Reserve now' };
    expect(previewCtx('r1', data, 'en').L.reserve).toBe('Reserve now');
    const draft = { ...data.content, labels: { reserve: { en: 'From draft' } } };
    const req = new Request('https://x.test/', { method: 'POST', body: JSON.stringify({ content: draft }) });
    expect(previewCtx('r1', data, 'en', await readDraft(req)).L.reserve).toBe('From draft');
  });

  it('language links stay in the preview of this restaurant', () => {
    const x = previewCtx('r1', previewData(), 'en');
    expect(x.langs).toEqual([
      { code: 'nl', href: '/r1/nl/', current: false },
      { code: 'en', href: '/r1/en/', current: true },
      { code: 'fr', href: '/r1/fr/', current: false },
    ]);
  });

  it("shows the restaurant's own PDFs inline, other PDFs stay links", () => {
    expect(previewCtx('r1', previewData(), 'nl').menus.map((m) => m.embed)).toEqual([true, false, false]);
  });

  it('a draft replaces the saved content, including its languages', () => {
    const data = previewData();
    expect(() => previewCtx('r1', data, 'de')).toThrow(PreviewError);
    const draft = { ...data.content, template: 'cafe' as const, languages: [...data.content.languages, 'de' as const] };
    const x = previewCtx('r1', data, 'de', draft);
    expect(x.c.template).toBe('cafe');
    expect(x.lang).toBe('de');
  });
});
