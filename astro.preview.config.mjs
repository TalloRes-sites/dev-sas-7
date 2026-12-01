// @ts-check
// Live preview for the TalloRes app: the same templates as the site, rendered per request in one shared
// Cloudflare Worker with data from the TalloRes API. See docs/preview.md. The site itself uses astro.config.mjs.
import { resolve } from 'node:path';
import cloudflare from '@astrojs/cloudflare';
import { defineConfig } from 'astro/config';

export default defineConfig({
  srcDir: './preview',
  outDir: './dist-preview',
  output: 'server',
  trailingSlash: 'always',
  session: false,
  // Every page has the fonts of all five templates, so let browsers cache that stylesheet.
  build: { inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  server: { port: 4322 },
  adapter: cloudflare({ configPath: 'wrangler.preview.jsonc', imageService: 'passthrough' }),
  vite: {
    // There is no assets/ folder in preview/, so Img.astro uses the CDN URLs as they are.
    resolve: { alias: { '@site': resolve('preview') } },
  },
});
