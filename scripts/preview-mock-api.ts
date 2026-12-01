// Stand-in for the TalloRes API and app, to run the live preview locally and in its e2e tests.
// Contract: docs/preview.md. Serves the data in site/ (or SITE_DIR) the way the API does.
//
//   npm run preview-site:mock      then open http://localhost:8788/ (the preview must run on port 4322)
//
// Tokens:          test-token and new-token work, any other token gets a 401.
// Restaurant ids:  demo, or demo-<template> for another template.
//                  missing = 404, broken = 500, invalid = data that breaks the contract, moved = redirect.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { TEMPLATE_ORDER, TEMPLATES } from '../src/lib/catalog';
import { loadSite, mapAssetUrls } from '../src/lib/site-data';
import type { TemplateId } from '../src/lib/types';

const PORT = 8788;
const PREVIEW = 'http://localhost:4322';
const TOKENS = ['test-token', 'new-token'];
const MIME: Record<string, string> = { '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif' };

const { restaurant, source, translations, dir } = loadSite();
const assets = join(dir, 'assets') + sep;
const assetBase = `http://localhost:${PORT}/cdn/websites/demo/`;

function previewData(template: TemplateId = source.template) {
  const palette = TEMPLATES[template].palettes.some((p) => p.name === source.palette) ? source.palette : TEMPLATES[template].palettes[0].name;
  // The API stores absolute URLs.
  const content = mapAssetUrls({ ...source, template, palette }, (u) => u.replace(/^assets\//, assetBase));
  return { restaurant, content, translations, assetBase };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

/** Plays the TalloRes app. The e2e tests use window.send() and window.messages. */
const APP = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock TalloRes app</title>
<style>
body{margin:0;height:100vh;display:flex;flex-direction:column;font:15px/1.4 system-ui,sans-serif}
form{display:flex;flex-wrap:wrap;gap:12px;padding:12px}
input{width:24em;max-width:100%}
iframe{flex:1;width:100%;border:0;border-top:1px solid #ccc}
</style>
</head>
<body>
<form>
<label>Tagline <input name="tagline"></label>
<label>Template <select name="template"></select></label>
<label>Palette <select name="palette"></select></label>
<label>Language <select name="lang"><option>nl<option>en<option>fr</select></label>
<output></output>
</form>
<iframe title="Preview"></iframe>
<script type="module">
const PREVIEW = ${JSON.stringify(PREVIEW)};
const PALETTES = ${JSON.stringify(Object.fromEntries(TEMPLATE_ORDER.map((t) => [t, TEMPLATES[t].palettes.map((p) => p.name)])))};
const query = new URLSearchParams(location.search);
const id = query.get('id') ?? 'demo';
const token = query.get('token') ?? 'test-token';
const frame = document.querySelector('iframe');
const form = document.querySelector('form');
const { tagline, template, palette, lang } = form.elements;
const options = (select, names) => select.replaceChildren(...names.map((n) => new Option(n)));

window.messages = [];
window.send = (message) => frame.contentWindow.postMessage({ type: 'tallores:preview-draft', ...message }, PREVIEW);

const res = await fetch('/api/Restaurant/' + id + '/website/preview', { headers: { 'X-Preview-Token': token } });
if (res.ok) {
  const { content } = await res.json();
  window.draft = content;
  const main = content.languages[0];
  options(template, Object.keys(PALETTES));
  template.value = content.template;
  options(palette, PALETTES[content.template]);
  palette.value = content.palette;
  lang.value = query.get('lang') ?? main;
  tagline.value = content.fields.tagline?.[main] ?? '';
  form.addEventListener('input', (e) => {
    if (e.target === template) options(palette, PALETTES[template.value]);
    const fields = { ...window.draft.fields, tagline: { ...window.draft.fields.tagline, [main]: tagline.value } };
    window.draft = { ...window.draft, template: template.value, palette: palette.value, fields };
    // Only send lang when the user changes it here: the visitor can also change it inside the preview.
    window.send({ content: window.draft, ...(e.target === lang && { lang: lang.value }) });
  });
}
form.addEventListener('submit', (e) => e.preventDefault());

addEventListener('message', (e) => {
  if (e.origin !== PREVIEW || e.source !== frame.contentWindow || !e.data?.type?.startsWith('tallores:preview-')) return;
  window.messages.push(e.data);
  document.querySelector('output').value = JSON.stringify(e.data);
  if (e.data.type === 'tallores:preview-ready') {
    lang.value = e.data.lang;
    // ?silent: the e2e tests decide themselves which drafts are sent.
    if (window.draft && !query.has('silent')) window.send({ content: window.draft });
  }
});
frame.src = PREVIEW + '/' + id + '/' + (query.get('lang') ?? 'nl') + '/?token=' + encodeURIComponent(token);
</script>
</body>
</html>`;

createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(APP);
    return;
  }

  if (pathname.startsWith('/cdn/websites/demo/')) {
    const file = normalize(join(assets, decodeURIComponent(pathname.slice('/cdn/websites/demo/'.length))));
    if (!file.startsWith(assets) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
    createReadStream(file).pipe(res);
    return;
  }

  const id = pathname.match(/^\/api\/Restaurant\/([^/]+)\/website\/preview$/)?.[1];
  if (!id || req.method !== 'GET') return json(res, 404, {});
  if (!TOKENS.includes(String(req.headers['x-preview-token']))) return json(res, 401, {});
  if (id === 'broken') return json(res, 500, { detail: 'secret API detail' });
  if (id === 'invalid') return json(res, 200, { ...previewData(), restaurant: { name: 'secret API detail' } });
  if (id === 'moved') {
    res.writeHead(302, { Location: '/api/Restaurant/demo/website/preview' }).end();
    return;
  }
  const template = id.replace(/^demo-/, '') as TemplateId;
  if (id === 'demo') return json(res, 200, previewData());
  if (id.startsWith('demo-') && TEMPLATE_ORDER.includes(template)) return json(res, 200, previewData(template));
  json(res, 404, {});
}).listen(PORT, () => console.log(`Mock TalloRes API and app: http://localhost:${PORT}/`));
