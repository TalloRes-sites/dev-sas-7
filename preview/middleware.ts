// Headers for every preview response: drafts are private and only the TalloRes app may embed them.
import { defineMiddleware } from 'astro:middleware';
import { appOrigins } from './lib/request';

export const onRequest = defineMiddleware(async (_, next) => {
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  // The token is in the URL. Other sites (widget, CDN, map) only get the origin.
  out.headers.set('Referrer-Policy', 'strict-origin');
  out.headers.set('Content-Security-Policy', `frame-ancestors ${appOrigins().join(' ')}`);
  return out;
});
