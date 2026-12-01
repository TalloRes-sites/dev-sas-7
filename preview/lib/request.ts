// Request handling shared by the preview pages.
import { env } from 'cloudflare:workers';
import type { Ctx } from '../../src/lib/ctx';
import { previewCtx } from './ctx';
import { checkDraftType, fetchPreview, PreviewError, readDraft, type PreviewData } from './data';

/** Origins of the TalloRes app: they may embed the preview and send drafts. */
export const appOrigins = () => env.APP_ORIGINS.split(/\s+/).filter(Boolean);

const getToken = (req: Request) => new URL(req.url).searchParams.get('token');

/** The error as JSON (draft renders), or as a small page that also tells the app. */
export function errorResponse(e: unknown, req: Request): Response {
  if (!(e instanceof PreviewError)) console.error(e);
  const { status, message, issues } = e instanceof PreviewError ? e : new PreviewError(500, 'The preview could not be shown');
  if (req.method === 'POST') return Response.json({ message, issues }, { status });
  // `message` is always one of our own fixed texts, so it needs no escaping.
  const event = JSON.stringify({ type: 'tallores:preview-error', status, message });
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${status}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:17px/1.6 system-ui,sans-serif">
<main style="text-align:center;padding:24px"><h1>${status}</h1><p>${message}</p></main>
<script>if(parent!==window)parent.postMessage(${event},'*')</script>
</body>
</html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** Saved data, always fresh. Throws PreviewError. */
export const loadSaved = (req: Request, restaurantId: string | undefined): Promise<PreviewData> =>
  fetchPreview(restaurantId, getToken(req), { apiUrl: env.TALLORES_API_URL });

/** View model for a page: the saved content (GET), or the draft in the body (POST, only with `drafts`). */
export async function loadPage(req: Request, params: Record<string, string | undefined>, { drafts = false } = {}): Promise<Ctx | Response> {
  const { restaurantId, lang } = params;
  try {
    if (req.method === 'GET' || req.method === 'HEAD') return previewCtx(restaurantId!, await loadSaved(req, restaurantId), lang);
    if (!drafts || req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: drafts ? 'GET, HEAD, POST' : 'GET, HEAD' } });
    checkDraftType(req);
    // Check the token before reading the body.
    const data = await fetchPreview(restaurantId, getToken(req), { apiUrl: env.TALLORES_API_URL, allowCached: true });
    return previewCtx(restaurantId!, data, lang, await readDraft(req));
  } catch (e) {
    return errorResponse(e, req);
  }
}
