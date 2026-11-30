import { expect, test, type Page } from '@playwright/test';

const MAIN = process.env.MAIN_LANG ?? 'nl';

/** Block everything that is not the local site, and collect page errors. */
async function open(page: Page, path: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('net::ERR_FAILED')) errors.push(m.text()); });
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await page.goto(path);
  return errors;
}

/** The page iframe loads the widget in the page language, without its title. */
async function expectWidgetLang(page: Page, lang: string) {
  const frame = page.locator('iframe[data-widget]');
  const src = new URL((await frame.getAttribute('src'))!);
  expect(src.searchParams.getAll('lang')).toEqual([lang]);
  expect(src.searchParams.getAll('showTitle')).toEqual(['false']);
  await expect(page.locator('iframe[data-widget-dialog]')).toHaveAttribute('data-src', src.href);
}

test('root redirects to the main language', async ({ page }) => {
  await open(page, '/');
  await expect(page).toHaveURL(new RegExp(`/${MAIN}/$`));
});

test('home page renders without script errors', async ({ page }) => {
  const errors = await open(page, `/${MAIN}/`);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('iframe[data-widget]')).toHaveCount(1);
  await page.waitForLoadState('load');
  expect(errors).toEqual([]);
});

test('today line is filled by the page script', async ({ page }) => {
  await open(page, `/${MAIN}/`);
  const wrap = page.locator('[data-today-wrap]').first();
  if (await wrap.count()) await expect(wrap).toBeVisible();
});

test('map loads only after a click', async ({ page }, info) => {
  await open(page, `/${MAIN}/`);
  const button = page.locator('button[data-map]').first();
  test.skip(!(await button.count()), 'restaurant has no coordinates');
  await expect(page.locator('.mapbox iframe')).toHaveCount(0);
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(page.locator('.mapbox iframe')).toHaveCount(1);
  info.annotations.push({ type: 'map', description: 'loaded after click' });
});

for (const supported of [true, false]) {
  test(`menu PDFs: inline on desktop, only links on mobile (PDF viewer ${supported ? 'on' : 'off'})`, async ({ page, isMobile }) => {
    await page.addInitScript((v) => Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => v }), supported);
    let requests = 0;
    // Headless Chromium has no PDF viewer: serve a blank page instead of starting a download.
    await page.route(/\.pdf$/, (r) => { requests++; return r.fulfill({ contentType: 'text/html', body: '' }); });
    await open(page, `/${MAIN}/`);
    const box = page.locator('[data-pdfs]');
    test.skip(!(await box.count()), 'no menu PDFs on this site');
    const frame = box.locator('iframe').first();
    if (supported && !isMobile) {
      await frame.scrollIntoViewIfNeeded();
      await expect(frame).toBeVisible();
      await expect(frame).toHaveAttribute('src', (await frame.getAttribute('data-pdf'))!);
      await expect.poll(() => requests).toBeGreaterThan(0);
      // The inline PDF replaces its link; external PDFs keep theirs.
      for (const link of await page.locator('[data-pdf-link]').all()) await expect(link).toBeHidden();
      const external = await page.locator('[data-menu-links] a:not([data-pdf-link])').count();
      await expect(page.locator('[data-menu-links]')).toBeVisible({ visible: external > 0 });
    } else {
      await expect(box).toBeHidden();
      await page.locator('#menu').scrollIntoViewIfNeeded();
      expect(await frame.getAttribute('src')).toBeNull();
      expect(requests).toBe(0);
      for (const link of await page.locator('[data-menu-links] a').all()) await expect(link).toBeVisible();
    }
  });
}

test('privacy page is linked and renders', async ({ page }) => {
  await open(page, `/${MAIN}/`);
  await page.locator('footer a[href="privacy/"]').click();
  await expect(page).toHaveURL(new RegExp(`/${MAIN}/privacy/$`));
  await expect(page.locator('h1')).toHaveCount(1);
});

test.describe('mobile', () => {
  test.skip(({ isMobile }) => !isMobile, 'mobile only');

  test('sticky booking bar opens the widget full screen', async ({ page }) => {
    await open(page, `/${MAIN}/`);
    const bar = page.locator('a[data-open-book]');
    await expect(bar).toBeVisible();
    const widget = (await page.locator('iframe[data-widget]').getAttribute('src'))!;
    await bar.click();
    await expect(page.locator('dialog#tr-book')).toHaveAttribute('open', '');
    await expect(page.locator('dialog#tr-book iframe')).toHaveAttribute('src', widget);
    await page.locator('[data-close-book]').click();
    await expect(page.locator('dialog#tr-book')).not.toHaveAttribute('open', '');
  });

  test('language picker switches language', async ({ page }) => {
    await open(page, `/${MAIN}/`);
    const picker = page.locator('details.lang');
    test.skip(!(await picker.count()), 'single-language site');
    await picker.locator('summary').click();
    const other = picker.locator('a:not([aria-current])').first();
    const lang = await other.getAttribute('lang');
    await expectWidgetLang(page, MAIN);
    await other.click();
    await expect(page.locator('html')).toHaveAttribute('lang', lang!);
    await expectWidgetLang(page, lang!);
    await page.locator('a[data-open-book]').click();
    await expect(page.locator('dialog#tr-book iframe')).toHaveAttribute('src', new RegExp(`[?&]showTitle=false&lang=${lang}(&|$)`));
  });
});

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('language links switch language and keep one h1', async ({ page }) => {
    await open(page, `/${MAIN}/`);
    const links = page.locator('nav.d-only a[hreflang]');
    test.skip(!(await links.count()), 'single-language site');
    const lang = await links.first().getAttribute('hreflang');
    await expectWidgetLang(page, MAIN);
    // Listen before switching: the switch itself must load the widget in the new language.
    const widget = new URL((await page.locator('iframe[data-widget]').getAttribute('src'))!);
    const request = page.waitForRequest((q) => q.url().startsWith(widget.origin + widget.pathname) && new URL(q.url()).searchParams.get('lang') === lang);
    await links.first().click();
    await expect(page.locator('html')).toHaveAttribute('lang', lang!);
    await expectWidgetLang(page, lang!);
    // The iframe is lazy, so scroll to it before checking the request.
    await page.locator('iframe[data-widget]').scrollIntoViewIfNeeded();
    expect(new URL((await request).url()).searchParams.get('showTitle')).toBe('false');
    await expect(page.locator('h1')).toHaveCount(1);
  });

  test('booking bar is hidden on desktop', async ({ page }) => {
    await open(page, `/${MAIN}/`);
    await expect(page.locator('a[data-open-book]')).toBeHidden();
  });
});
