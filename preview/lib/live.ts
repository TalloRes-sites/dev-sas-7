// Browser script of the preview pages. Messages to and from the TalloRes app: docs/preview.md.
import { Idiomorph } from 'idiomorph';
import { BASE_CSS } from '../../src/lib/page';

const settings = document.getElementById('tr-live')!.dataset;
const origins: string[] = JSON.parse(settings.origins!);
const root = `/${location.pathname.split('/')[1]}/`;
let token = new URLSearchParams(location.search).get('token') ?? '';

/** '*' is fine: these messages hold no content, and frame-ancestors only lets the app embed this page. */
function notify(type: 'ready' | 'rendered' | 'error', data: object) {
  if (parent !== window) parent.postMessage({ type: `tallores:preview-${type}`, ...data }, '*');
}

const withToken = (path: string) => `${path}?${new URLSearchParams({ token })}`;

/** Links to other preview pages need the token too. */
function updateLinks() {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]:not([href^="#"])')) {
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin && url.pathname.startsWith(root)) a.setAttribute('href', withToken(url.pathname));
  }
}

// ---------- drafts ----------

/** Set in the browser (page script, visitor), so the server HTML must not reset it. */
function keepAttribute(attr: string, el: Element) {
  return (attr === 'style' && el.matches('iframe[data-widget]'))
    || (attr === 'src' && el.matches('iframe[data-pdf],iframe[data-widget-dialog]'))
    || (attr === 'open' && el.matches('dialog,details'));
}

const isScript = (n: Node) => n.nodeName === 'SCRIPT';
/** The template's own CSS (Document.astro). Fonts are in a stylesheet that is the same for all templates. */
const templateStyle = (d: Document) => [...d.head.querySelectorAll('style')].find((s) => s.textContent?.startsWith(BASE_CSS));

/** Changes the page to the new HTML in place: no reload, so the widget and the scroll position stay. */
function show(html: string, lang: string) {
  const next = new DOMParser().parseFromString(html, 'text/html');
  const { scrollX, scrollY } = window;
  document.title = next.title;
  document.documentElement.lang = next.documentElement.lang;
  const style = templateStyle(document);
  const css = templateStyle(next)?.textContent;
  if (style && css && style.textContent !== css) style.textContent = css;
  Idiomorph.morph(document.body, [...next.body.childNodes], {
    morphStyle: 'innerHTML',
    callbacks: {
      beforeAttributeUpdated: (attr, el) => !keepAttribute(attr, el),
      // Scripts are the same on every render and must run only once.
      beforeNodeAdded: (n) => !isScript(n),
      beforeNodeMorphed: (n) => !isScript(n),
      beforeNodeRemoved: (n) => !isScript(n),
    },
  });
  // Before updateLinks(): relative links depend on the URL.
  history.replaceState(history.state, '', withToken(`${root}${lang}/`) + location.hash);
  updateLinks();
  dispatchEvent(new Event('tallores:render'));
  scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
}

let shown = document.documentElement.lang;
/** Kept apart from the draft: a newer draft without `lang` must not undo a language switch that is still waiting. */
let wanted = shown;
let waiting: { content: unknown } | undefined;
let busy = false;

async function render(content: unknown) {
  const lang = wanted;
  try {
    const res = await fetch(withToken(`${root}${lang}/`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      show(await res.text(), lang);
      shown = lang;
      notify('rendered', { lang });
      return;
    }
    // An unknown language must not block the next drafts.
    if (res.status === 404 && wanted === lang) wanted = shown;
    const { message = 'The preview could not be updated', issues } = await res.json().catch(() => ({}));
    notify('error', { status: res.status, message, issues });
  } catch (e) {
    console.error(e);
    notify('error', { status: 0, message: 'The preview could not be updated' });
  }
}

/** One render at a time. Only the newest draft waits, so fast typing never builds up a queue. */
async function renderWaiting() {
  if (busy) return;
  busy = true;
  while (waiting) {
    const { content } = waiting;
    waiting = undefined;
    await render(content);
  }
  busy = false;
}

updateLinks();

if (settings.drafts !== undefined) {
  addEventListener('message', (e) => {
    if (e.source !== parent || parent === window || !origins.includes(e.origin) || e.data?.type !== 'tallores:preview-draft') return;
    const { content, lang, token: newToken } = e.data;
    if (typeof newToken === 'string' && newToken && newToken !== token) {
      token = newToken;
      updateLinks();
    }
    if (typeof lang === 'string' && /^[a-z]{2}$/.test(lang)) wanted = lang;
    waiting = { content };
    void renderWaiting();
  });
  const ready = () => notify('ready', { lang: shown });
  ready();
  // Back button: the browser can restore the page with an old draft, without loading it again.
  addEventListener('pageshow', (e) => { if (e.persisted) ready(); });
}
