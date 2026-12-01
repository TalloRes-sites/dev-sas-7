# Data contract: TalloRes app → restaurant site repo

The TalloRes app publishes a restaurant website by committing files to the `site/` folder of that
restaurant's repository (on `main`). Each commit triggers `.github/workflows/deploy.yml`, which
builds and deploys the site. The schemas are enforced at build time by `src/lib/site-data.ts`; an
invalid file fails the build with the failing path (e.g. `hours.0.day: Too big`).

| Path | Owner | Contents |
|---|---|---|
| `site/restaurant.json` | TalloRes | `RestaurantData`: facts from TalloRes, never edited on the site |
| `site/content.json` | TalloRes (website CMS) | `SiteContent`: template, palette, languages, copy, labels, photos, menus, SEO, with all translations |
| `site/assets/**` | TalloRes | Uploaded photos (jpg/png/webp/avif), logo, menu PDFs |

The TypeScript types are in [`src/lib/types.ts`](../src/lib/types.ts). This page lists the
practical rules.

## `restaurant.json` (RestaurantData)

```jsonc
{
  "name": "Brasserie Lindeboom",
  "cuisine": "Brasserie",                       // optional
  "address": { "street": "Ijzerenleen 21", "postalCode": "2800", "city": "Mechelen", "country": "BE" },
  "geo": { "lat": 51.0259, "lng": 4.4776 },     // optional; without it the map is hidden
  "phone": "015 00 00 00",
  "email": "hallo@brasserielindeboom.be",
  "hours": [ { "day": 1, "ranges": [["12:00", "14:00"], ["18:00", "22:00"]] } ],  // day 0 = Monday
  "closures": [ { "date": "2026-12-24" } ],     // past dates are ignored at build time
  "company": { "name": "Brasserie Lindeboom BV", "enterpriseNumber": "BE 0123.456.789" },
  "widgetFormId": "mjrbnz296awyjw",             // only used without widgetUrl: https://widget.tallores.com/form/<id>
  "widgetUrl": "https://widget.tallores.com/form/mjrbnz296awyjw", // optional; full URL with form id, no query or hash
  "vouchers": { "enabled": true, "url": "https://vouchers.tallores.com/lindeboom" },
  "maxOnlinePartySize": 10,                     // optional; drives "More than 10 people? Call us"
  "siteUrl": "https://lindeboom.tallores.site"  // canonical URL, no trailing slash
}
```

`siteUrl` becomes the canonical URL, so change it when the restaurant connects its own domain.

## `content.json` (SiteContent)

Exactly what the CMS stores (`defaultContent()` in `src/lib/content.ts` creates the first version):

- `template`: `klassiek` | `minimal` | `bold` | `trattoria` | `cafe`. `palette` is a palette name
  of that template; an unknown name falls back to the first palette.
- `languages`: `languages[0]` is the main language. The site always also publishes **nl, en and
  fr**, even when they aren't in `languages`. So every text needs these three languages, plus any
  others in `languages`. Missing texts fall back to the main language.
- `fields`: copy per field and language (`{ "tagline": { "nl": "…" } }`). Limits are in
  `FIELD_LIMITS` (`src/lib/catalog.ts`).
- `labels`: fixed labels per language, in the same format as `fields`
  (`{ "reserve": { "nl": "Reserveren", "en": "Book", "fr": "Réserver" } }`). `days` has a list of seven
  texts per language, starting with Monday. Keep `{n}` and `{phone}` in `groupLine`. `defaultLabels()` in
  `src/lib/labels.ts` returns all labels. Missing or empty labels use the default text for that language,
  or the English one if there is none. Unknown labels are ignored.
- `heroPhoto`, `aboutPhoto`, `gallery[]`: `{ "url": "assets/hero.jpg", "alt": { "nl": "…" } }`.
- `menus[]`: `{ "id", "url": "assets/lunch.pdf", "uploadedAt": "2026-11-03", "name": {…}, "description": {…} }`.
- `src/templates/<template>/translations.json` lists the `fields` and `labels` each template uses, with
  example copy. The site never shows that copy. `npm run translations:status` lists what is missing.
- The site can't tell when a translation is outdated. When a text changes, update its translations too.
- `logoUrl`, `socials` (`instagram` as `@handle` or a URL, `facebook`), `seo.title`, `seo.description`,
  `galleryOn`, `vouchersOn`, `edited`.

### Asset URLs

- **Relative paths** (`assets/hero.jpg`) refer to `site/assets/hero.jpg`. Photos are optimized at
  build time (WebP, 480/960/1600 px srcset), and all files are also published unchanged under
  `/assets/` (menu PDFs, `og:image`).
- **Absolute URLs** (`https://…`) are used as-is, without optimization. Prefer committing the file:
  menu PDFs are only shown inline (on desktop, instead of the link) when they are in `site/assets`. External ones, and
  all menus on phones and tablets, are only linked.
- Upload originals of at least 1600 px wide for hero photos.

The live preview gets the same data from the TalloRes API, with absolute CDN URLs for the assets. See
[preview.md](preview.md).

## Triggering a rebuild without a commit

When data that only lives in TalloRes changes (hours, closures, vouchers), either commit the new
`restaurant.json` (preferred: the repo history then shows what changed) or send:

```
POST https://api.github.com/repos/{owner}/{repo}/dispatches
{ "event_type": "tallores-data-changed" }
```

There is no scheduled rebuild: past closures drop off the page and the JSON-LD at the next deploy.

## What TalloRes must not do

- Commit anything outside `site/`. Code changes go through pull requests.
- Rely on fields that aren't in the schema: unknown fields are ignored.
