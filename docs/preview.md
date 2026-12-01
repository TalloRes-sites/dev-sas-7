# Live preview

The TalloRes app shows a restaurant's website while someone edits it, without a build per change.
One Cloudflare Worker, shared by all restaurants, renders the templates in this repo on request:

```
https://restosite.tallores.site/{restaurantId}/{lang}/?token=…
```

It uses the same templates as the live sites, but gets its data from the TalloRes API instead of `site/`.
The live sites are still static and don't use this Worker.

```
Load:  iframe  GET  /{id}/nl/?token=T            → Worker → API → HTML
Edit:  app     postMessage(draft)                → iframe
       iframe  POST /{id}/nl/?token=T {content}  → Worker → HTML, shown without a page load
```

- The Worker calls the API, not the browser: Astro components only render on the server.
- A draft only replaces `content`. Restaurant data, translations and `assetBase` always come from the API.
- The Worker stores nothing. It keeps API data in memory for 30 seconds, per restaurant and token, and
  uses it only to render drafts. Page loads always get fresh data. So a token that has expired can still
  render drafts for up to 30 seconds.

## What the API must provide

Neither endpoint exists in the TalloRes API yet.

### Create a token

`POST /api/Restaurant/{id}/website/preview-token`, Manager role or higher:

```json
{ "token": "…", "expiresAt": "2026-12-01T12:00:00Z" }
```

The token is in the preview URL, so it can end up in browser history and logs. It must therefore be
short-lived (1 hour suggested), read-only and valid for one restaurant. It has at most 4096
characters: printable ASCII, no spaces. Anyone with the link can see the draft until the token expires.

### Get the preview data

`GET /api/Restaurant/{id}/website/preview`, with the token in the `X-Preview-Token` header. There is no
user login, but the token must be valid for **this** restaurant.

```jsonc
{
  "restaurant": { },    // RestaurantData, same JSON as GET …/website/restaurant-data
  "content": { },       // saved SiteContent, same JSON as GET …/website/content (absolute asset URLs)
  "translations": { },  // site/translations.json from main in the restaurant's repo
  "assetBase": "https://<cdn>/websites/{id}/"
}
```

- `translations`: cache this in the API. Return `{}` if the repo or the file doesn't exist. **Never return
  the template's demo translations**: a new repo contains them until its first TalloRes commit.
- `assetBase`: the restaurant's folder on the CDN. It must end with `/` and match the start of the asset URLs
  in `content`. The Worker uses it to turn those URLs into `assets/<name>`, which is how `translations.json`
  identifies photos. Without a match, photos lose their translated alt texts and menu PDFs aren't shown inline.
- The CDN must allow PDFs in an iframe on the preview domain (no `X-Frame-Options`, no blocking
  `frame-ancestors`).
- Status: `200`, `401`/`403` for the token, `404` for an unknown restaurant or no content. The Worker turns
  every other status (including redirects), and data that doesn't match the schema, into a `502`. It also
  stops waiting for the API after 10 seconds.

Restaurant ids can contain letters, digits, `_` and `-` (at most 64 characters).

## What the app must do

Load the preview in an iframe with a `src`, not `srcDoc`. If the iframe has a `sandbox`, it needs
`allow-scripts allow-same-origin allow-popups`. Without `allow-same-origin` the page has no real origin, so
drafts don't work.

Send messages to the exact preview origin, never to `*`. For every message received, check that
`event.origin` is the preview origin and `event.source` is the iframe's window.

| Direction | Message | When |
|---|---|---|
| iframe → app | `{ type: 'tallores:preview-ready', lang }` | A home page has loaded |
| app → iframe | `{ type: 'tallores:preview-draft', content, lang?, token? }` | `content` is the complete `SiteContent` |
| iframe → app | `{ type: 'tallores:preview-rendered', lang }` | The draft is shown |
| iframe → app | `{ type: 'tallores:preview-error', status, message, issues? }` | See below |

- **On `ready`, send the current draft without `lang`.** The page first shows the saved content. With `lang`,
  a click on a language link in the preview would switch straight back.
- Send `lang` only when the user switches language in the app.
- You can send a draft on every keystroke. The page renders one at a time and skips to the newest, so not
  every draft gets its own `rendered` message.
- Get a new token before the old one expires, and send it as `token` with the next draft.
- On an error, the page keeps the last version that worked:

| `status` | Meaning | What to do |
|---|---|---|
| 401, 403 | Token expired or not valid | Get a new token and send the draft again with it. If the page itself didn't load (no `ready` yet, or after a link click), set a new iframe `src`. |
| 404 | Unknown restaurant or no content, or the language isn't in the draft | |
| 413, 422 | Draft larger than 256 KB, or not valid. For invalid content, `issues` lists the failing fields | Send a corrected draft |
| 502, 500, 0 | API error, Worker error, or no connection or timeout | Try again later |

`message` is English and meant for developers. Show the user a translated message based on `status`.

The privacy page doesn't show drafts and doesn't send `ready`. It can only send an error, when it fails to load.

## Security

- All preview pages and error pages have `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`,
  `Referrer-Policy: strict-origin` (other sites never see the token) and a CSP `frame-ancestors` with the
  origins in `APP_ORIGINS`. Astro's redirect to add a missing final `/` has no content and doesn't have
  these headers.
- The page only accepts drafts from its parent window, on an origin in `APP_ORIGINS`.
- Draft POSTs must be JSON and there are no CORS headers, so other sites can't send drafts.
- Worker logs (`observability`) are off because they would contain URLs with tokens. **Keep them off**, and
  check any other logging on the `tallores.site` zone (such as Logpush).

## Run it locally

```
npm run preview-site:mock     # mock API and a small mock app, http://localhost:8788/
npm run preview-site:dev      # the preview, http://localhost:4322
```

Then open <http://localhost:8788/>. The mock API uses the data in `site/`. The options are at the top of
`scripts/preview-mock-api.ts` (for example `?id=demo-bold` or `?token=expired`).
URLs need their final `/` here: the dev server shows a help page where the deployed Worker redirects.

To use a real API, create `.dev.vars` (not in git) with `TALLORES_API_URL=…`, and `APP_ORIGINS=…` if needed.

Tests: `tests/preview.test.ts` is part of `npm run check`. For the browser tests, which run the built
Worker against the mock API:

```
npm run preview-site:build    # without CLOUDFLARE_ENV
npm run preview-site:e2e
```

The browser tests need the demo data in `site/`, so CI only runs them in this repo, not in restaurant repos.

## Deploy

`.github/workflows/deploy-preview.yml` runs on every push to `main`, or manually. It tests the preview,
then deploys it to dev and then to production. It only runs in `TalloRes-sites/RestoSite`.

| `CLOUDFLARE_ENV` | Worker | Domain |
|---|---|---|
| `dev` | `restosite-preview-dev` | `restosite-dev.tallores.site` |
| `production` | `restosite-preview` | `restosite.tallores.site` |
| not set | `restosite-preview-local` | none, for local use and tests |

The API URL and app origins for each environment are in `wrangler.preview.jsonc`. The environment is set when
building, so build each one separately. Then deploy the config generated by that build:
`wrangler deploy --config dist-preview/server/wrangler.json`.

**Always pass `--config` to `wrangler deploy`.** A preview build writes `.wrangler/deploy/config.json`, which
makes a plain `wrangler deploy` deploy the preview instead of the site. `npm run deploy` and `deploy.yml`
already pass `--config wrangler.jsonc`.

Before the first deploy:

1. The `tallores.site` zone must be in the Cloudflare account that CI uses (`CLOUDFLARE_ACCOUNT_ID`).
   `tallores.com` can't be used for this: its DNS is on Azure, and Workers Custom Domains need a Cloudflare zone.
2. `CLOUDFLARE_API_TOKEN` needs *Workers Scripts: Edit* on the account and *Workers Routes: Edit* on the
   `tallores.site` zone. Working restaurant deploys don't prove the second one: `deploy.yml` doesn't connect
   domains. The TalloRes API does, with its own token.
3. Reserve the slugs `restosite` and `restosite-dev` in the TalloRes API (`WebsiteSlug` in EasyRes), and check
   that no restaurant uses them. Restaurant sites are on `<slug>.tallores.site`, so a restaurant with one of
   these slugs would claim the preview's address.
4. Check the API URLs and app origins in `wrangler.preview.jsonc`. `app-dev.tallores.com` only appears in the
   app's deployment docs.

The Worker can be deployed before the API endpoints exist. Until then, previews only show errors.

## Limits

- The preview uses the templates on this repo's `main`. A restaurant repo can have custom code, or an older or
  newer version of the templates. The preview doesn't show those differences.
- Photos come straight from the CDN, without the resized versions (`srcset`) of the live site. Canonical URLs
  and structured data contain the live site's address.
- If a visitor opened the map, it closes again on the next edit.

## Code

| Part | Where |
|---|---|
| Config | `astro.preview.config.mjs`, `wrangler.preview.jsonc` |
| Pages and headers | `preview/pages/`, `preview/middleware.ts` |
| API call, cache, draft checks, asset URLs | `preview/lib/data.ts` |
| View model (language links, inline PDFs) | `preview/lib/ctx.ts` |
| Requests and errors | `preview/lib/request.ts` |
| Browser script (messages, updating the page) | `preview/lib/live.ts`, `preview/components/Live.astro` |
| Data contract, shared with the live sites | `src/lib/site-model.ts` |

After each update, `live.ts` sends a `tallores:render` event. `SITE_SCRIPT` (`src/lib/page.ts`) then runs
its `apply()` again. **Everything in `apply()` must be safe to run more than once.** Handle clicks on the
document. If the script sets an attribute that must survive an update, add it to `keepAttribute()` in `live.ts`.
