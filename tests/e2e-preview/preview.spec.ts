// Live preview in workerd, with the mock TalloRes API and app (scripts/preview-mock-api.ts).
import { expect, test, type Frame, type Page } from '@playwright/test';
import { TEMPLATE_ORDER, TEMPLATES } from '../../src/lib/catalog';
import type { SiteContent } from '../../src/lib/types';

const PREVIEW = 'http://localhost:4322';
const APP = 'http://localhost:8788';
const TOKEN = '?token=test-token';

interface Message { type: string; lang?: string; status?: number; message?: string; issues?: string[] }
type AppWindow = Window & { messages: Message[]; draft: SiteContent; send: (m: object) => void };

/** Blocks other sites and collects page errors. `widgetLoads` counts loads of the reservation widget. */
async function watch(page: Page) {
  const seen = { errors: [] as string[], widgetLoads: 0 };
  page.on('pageerror', (e) => seen.errors.push(e.message));
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await page.route(/^https:\/\/widget\.tallores\.com\//, (r) => {
    seen.widgetLoads++;
    return r.fulfill({ contentType: 'text/html', body: 'widget' });
  });
  await page.route(/\.pdf$/, (r) => r.fulfill({ contentType: 'text/html', body: '' }));
  return seen;
}

/** Opens the mock app and waits until the preview is ready. It sends nothing by itself (?silent). */
async function openApp(page: Page, query = '') {
  const seen = await watch(page);
  await page.goto(`${APP}/?silent${query}`);
  await waitFor(page, 'ready');
  await page.waitForFunction(() => !!(window as unknown as AppWindow).draft);
  const frame = page.frames().find((f) => f.url().startsWith(PREVIEW))!;
  return { seen, frame };
}

const messages = (page: Page, type: string) =>
  page.evaluate((t) => (window as unknown as AppWindow).messages.filter((m) => m.type === `tallores:preview-${t}`), type);

async function waitFor(page: Page, type: string, count = 1) {
  await expect.poll(async () => (await messages(page, type)).length).toBeGreaterThanOrEqual(count);
  return (await messages(page, type)).at(-1)!;
}

/** Sends the saved content with these changes, as the app does on every edit. */
const send = (page: Page, changes: Partial<SiteContent> = {}, extra: object = {}) =>
  page.evaluate(([c, e]) => {
    const w = window as unknown as AppWindow;
    w.send({ content: { ...w.draft, ...c }, ...e });
  }, [changes, extra] as const);

const tagline = (page: Page, nl: string) =>
  page.evaluate((text) => ({ fields: { ...(window as unknown as AppWindow).draft.fields, tagline: { nl: text } } }), nl);

/** Marks the document, so a test can check that the page was never loaded again. */
const mark = (frame: Frame) => frame.evaluate(() => { (window as unknown as { marked: boolean }).marked = true; });
const isMarked = (frame: Frame) => frame.evaluate(() => (window as unknown as { marked?: boolean }).marked === true);

test.describe('pages', () => {
  for (const id of TEMPLATE_ORDER) {
    test(`${id} renders, with the token in its links`, async ({ page }) => {
      const { errors } = await watch(page);
      const res = await page.goto(`/demo-${id}/nl/${TOKEN}`);
      expect(res!.status()).toBe(200);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('img').first()).toHaveJSProperty('complete', true);
      expect(await page.locator('img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await expect(page.locator('nav.d-only a[hreflang="en"]')).toHaveAttribute('href', `/demo-${id}/en/${TOKEN}`);
      await page.locator('footer a[href*="privacy/"]').click();
      await expect(page).toHaveURL(`${PREVIEW}/demo-${id}/nl/privacy/${TOKEN}`);
      await expect(page.locator('h1')).toHaveCount(1);
      await page.locator(`a[href="/demo-${id}/nl/${TOKEN}"]`).click();
      await expect(page).toHaveURL(`${PREVIEW}/demo-${id}/nl/${TOKEN}`);
      expect(errors).toEqual([]);
    });
  }

  test('short URLs redirect and keep the token', async ({ page }) => {
    await watch(page);
    for (const path of ['/demo/', '/demo', '/demo/nl']) {
      await page.goto(path + TOKEN);
      await expect(page).toHaveURL(`${PREVIEW}/demo/nl/${TOKEN}`);
    }
  });

  test('every page and error is private and only for the app', async ({ request }) => {
    const cases: [string, number][] = [
      [`/demo/nl/${TOKEN}`, 200], [`/demo/nl/privacy/${TOKEN}`, 200],
      ['/demo/nl/', 401], ['/demo/nl/?token=expired', 401],
      [`/missing/nl/${TOKEN}`, 404], [`/demo/de/${TOKEN}`, 404], [`/a.b/nl/${TOKEN}`, 404],
      [`/broken/nl/${TOKEN}`, 502], [`/invalid/nl/${TOKEN}`, 502], [`/moved/nl/${TOKEN}`, 502],
    ];
    for (const [path, status] of cases) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(status);
      expect(res.headers(), path).toMatchObject({
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'strict-origin',
        'content-security-policy': `frame-ancestors ${APP}`,
      });
      expect(await res.text(), path).not.toContain('secret API detail');
    }
  });

  test('draft POSTs: errors as JSON, no CORS', async ({ request }) => {
    const post = (data: string, type = 'application/json', path = `/demo/nl/${TOKEN}`) => request.post(path, { data, headers: { 'Content-Type': type } });
    expect((await post('{}', 'text/plain')).status()).toBe(415);
    expect((await post('{}', 'application/json', '/demo/nl/?token=expired')).status()).toBe(401);
    expect((await post('{}', 'application/json', `/demo/nl/privacy/${TOKEN}`)).status()).toBe(405);
    expect((await post(`"${'x'.repeat(256 * 1024)}"`)).status()).toBe(413);
    const invalid = await post('{}');
    expect(invalid.status()).toBe(422);
    expect((await invalid.json()).issues.length).toBeGreaterThan(0);
    expect(invalid.headers()).not.toHaveProperty('access-control-allow-origin');
  });
});

test.describe('in the app', () => {
  test('a text edit keeps the page, scroll position and widget', async ({ page }) => {
    const { seen, frame } = await openApp(page);
    await mark(frame);
    const widget = frame.locator('iframe[data-widget]');
    await widget.scrollIntoViewIfNeeded();
    await expect.poll(() => seen.widgetLoads).toBe(1);
    // As the page script does when the widget sends its height.
    await widget.evaluate((f) => { f.style.height = '777px'; });
    const scroll = await frame.evaluate(() => scrollY);
    expect(scroll).toBeGreaterThan(0);

    await send(page, await tagline(page, 'Nieuwe slogan'));
    expect(await waitFor(page, 'rendered')).toMatchObject({ lang: 'nl' });
    await expect(frame.getByText('Nieuwe slogan').first()).toBeAttached();
    expect(await frame.evaluate(() => scrollY)).toBe(scroll);
    expect(await isMarked(frame)).toBe(true);
    await expect(widget).toHaveCSS('height', '777px');
    expect(seen.widgetLoads).toBe(1);
    expect(seen.errors).toEqual([]);
  });

  test('every template and palette, without loading the page again', async ({ page }) => {
    const { seen, frame } = await openApp(page);
    await mark(frame);
    let count = 0;
    for (const id of TEMPLATE_ORDER) {
      const palette = TEMPLATES[id].palettes[1];
      await send(page, { template: id, palette: palette.name });
      await waitFor(page, 'rendered', ++count);
      // Same result as a full page load of this draft.
      const html = await frame.evaluate(async (content) => {
        const res = await fetch(location.href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const texts = (d: Document) => [...d.querySelectorAll('.site h1,.site h2,.site a')].map((e) => e.textContent);
        const css = (d: Document) => [...d.head.querySelectorAll('style')].map((s) => s.textContent).join('');
        return { expected: [texts(doc), css(doc)], actual: [texts(document), css(document)] };
      }, { ...(await page.evaluate(() => (window as unknown as AppWindow).draft)), template: id, palette: palette.name });
      expect(html.actual).toEqual(html.expected);
      await expect(frame.locator('h1')).toHaveCount(1);
    }
    expect(await isMarked(frame)).toBe(true);
    expect(seen.errors).toEqual([]);
  });

  test('language: from the app, and from a link in the preview', async ({ page }) => {
    const { frame } = await openApp(page);
    await mark(frame);
    await send(page, {}, { lang: 'fr' });
    expect(await waitFor(page, 'rendered')).toMatchObject({ lang: 'fr' });
    await expect(frame.locator('html')).toHaveAttribute('lang', 'fr');
    expect(frame.url()).toBe(`${PREVIEW}/demo/fr/${TOKEN}`);
    await expect(frame.locator('footer a[href*="privacy/"]')).toHaveAttribute('href', `/demo/fr/privacy/${TOKEN}`);
    expect(await isMarked(frame)).toBe(true);

    // An unknown language is an error, but must not block the next drafts.
    await send(page, {}, { lang: 'de' });
    expect(await waitFor(page, 'error')).toMatchObject({ status: 404 });
    await send(page);
    expect(await waitFor(page, 'rendered', 2)).toMatchObject({ lang: 'fr' });

    // A link loads the page. The app answers "ready" without `lang`, so the language stays.
    await frame.locator('nav.d-only a[hreflang="en"]').click();
    expect(await waitFor(page, 'ready', 2)).toMatchObject({ lang: 'en' });
    await send(page);
    expect(await waitFor(page, 'rendered', 3)).toMatchObject({ lang: 'en' });
  });

  test('today, PDFs, map and booking dialog still work after several edits', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => true }));
    const { seen, frame } = await openApp(page);
    const pdf = frame.locator('iframe[data-pdf]').first();
    const pdfLoads: string[] = [];
    await pdf.scrollIntoViewIfNeeded();
    await expect(pdf).toHaveAttribute('src', /menu-m1\.pdf/);
    page.on('request', (r) => { if (r.url().includes('menu-m1.pdf')) pdfLoads.push(r.url()); });
    await page.waitForTimeout(300);
    pdfLoads.length = 0;

    for (let i = 1; i <= 3; i++) {
      await send(page, await tagline(page, `Versie ${i}`));
      await waitFor(page, 'rendered', i);
    }
    await expect(frame.locator('[data-day].is-today')).toHaveCount(1);
    await expect(frame.locator('[data-pdfs]')).toBeVisible();
    for (const link of await frame.locator('[data-pdf-link]').all()) await expect(link).toBeHidden();
    expect(pdfLoads).toEqual([]);

    await frame.locator('button[data-map]').click();
    await expect(frame.locator('.mapbox iframe')).toHaveCount(1);

    // The booking bar is only visible on phones, so click it from script.
    const dialog = frame.locator('dialog#tr-book');
    await frame.locator('[data-open-book]').first().dispatchEvent('click');
    await expect(dialog).toHaveAttribute('open', '');
    const src = (await dialog.locator('iframe').getAttribute('src'))!;
    expect(src).toBe(await dialog.locator('iframe').getAttribute('data-src'));
    await send(page, await tagline(page, 'Met open dialoog'));
    await waitFor(page, 'rendered', 4);
    await expect(dialog).toHaveAttribute('open', '');
    await expect(dialog.locator('iframe')).toHaveAttribute('src', src);
    await frame.locator('[data-close-book]').click();
    await expect(dialog).not.toHaveAttribute('open', '');
    expect(seen.errors).toEqual([]);
  });

  test('fast edits: the last draft wins, and a waiting language switch is kept', async ({ page }) => {
    const { seen, frame } = await openApp(page);
    let posts = 0;
    await page.route(`${PREVIEW}/demo/**`, async (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      posts++;
      await new Promise((ok) => setTimeout(ok, 200));
      return r.continue();
    });
    await page.evaluate(() => {
      const w = window as unknown as AppWindow;
      for (let i = 1; i <= 20; i++) {
        const fields = { ...w.draft.fields, tagline: { nl: `Versie ${i}`, fr: `Version ${i}` } };
        w.send({ content: { ...w.draft, fields }, ...(i === 10 && { lang: 'fr' }) });
      }
    });
    await expect(frame.getByText('Version 20').first()).toBeAttached();
    await expect(frame.locator('html')).toHaveAttribute('lang', 'fr');
    expect(posts).toBe(2); // the first draft, then only the newest
    expect(seen.errors).toEqual([]);
  });

  test('an invalid draft keeps the last good page', async ({ page }) => {
    const { frame } = await openApp(page);
    await send(page, await tagline(page, 'Goede versie'));
    await waitFor(page, 'rendered');
    await send(page, { template: 'nope' as SiteContent['template'] });
    const error = await waitFor(page, 'error');
    expect(error.status).toBe(422);
    expect(error.issues).toEqual([expect.stringMatching(/^template: /)]);
    await expect(frame.getByText('Goede versie').first()).toBeAttached();
    await send(page, await tagline(page, 'Weer goed'));
    await waitFor(page, 'rendered', 2);
    await expect(frame.getByText('Weer goed').first()).toBeAttached();
  });

  test('a new token works after a 401, also in links and the URL', async ({ page }) => {
    const { frame } = await openApp(page);
    await send(page, {}, { token: 'expired' });
    expect(await waitFor(page, 'error')).toMatchObject({ status: 401 });
    await send(page, {}, { token: 'new-token' });
    await waitFor(page, 'rendered');
    expect(frame.url()).toBe(`${PREVIEW}/demo/nl/?token=new-token`);
    await expect(frame.locator('nav.d-only a[hreflang="en"]')).toHaveAttribute('href', '/demo/en/?token=new-token');
  });

  test('the app hears about an error on the first load', async ({ page }) => {
    await watch(page);
    await page.goto(`${APP}/?token=expired`);
    expect(await waitFor(page, 'error')).toMatchObject({ status: 401 });
  });

  test('drafts from another origin or window are ignored', async ({ page }) => {
    const { frame } = await openApp(page);
    const draft = await page.evaluate(() => (window as unknown as AppWindow).draft);
    let posts = 0;
    page.on('request', (r) => { if (r.method() === 'POST') posts++; });
    await frame.evaluate((content) => {
      const data = { type: 'tallores:preview-draft', content };
      dispatchEvent(new MessageEvent('message', { data, origin: 'https://evil.example', source: parent }));
      dispatchEvent(new MessageEvent('message', { data, origin: 'http://localhost:8788', source: window }));
      window.postMessage(data, '*');
    }, draft);
    await page.waitForTimeout(500);
    expect(posts).toBe(0);
    // The same message from the app does work.
    await send(page);
    await waitFor(page, 'rendered');
    expect(posts).toBe(1);
  });

  test('other sites cannot embed the preview', async ({ page }) => {
    // The same app page on another origin. It must be a real server: Chrome blocks iframes to localhost
    // on pages from page.route(), so then frame-ancestors would never be checked.
    const blocked = page.waitForEvent('console', (m) => /frame-ancestors/.test(m.text()));
    await page.goto(APP.replace('localhost', '127.0.0.1'));
    await blocked;
    expect(await messages(page, 'ready')).toEqual([]);
  });

  test('the mock app sends edits from its form', async ({ page }) => {
    await watch(page);
    await page.goto(`${APP}/`);
    await waitFor(page, 'rendered');
    await page.getByLabel('Tagline').fill('Getypte slogan');
    await expect(page.frameLocator('iframe').getByText('Getypte slogan').first()).toBeAttached();
    await page.getByLabel('Language').selectOption('en');
    await expect(page.frameLocator('iframe').locator('html')).toHaveAttribute('lang', 'en');
  });
});
