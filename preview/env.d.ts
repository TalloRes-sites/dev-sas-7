/// <reference types="astro/client" />

// Vars from wrangler.preview.jsonc.
declare module 'cloudflare:workers' {
  export const env: {
    /** TalloRes API, without a trailing slash. */
    TALLORES_API_URL: string;
    /** Origins of the TalloRes app, separated by spaces. */
    APP_ORIGINS: string;
  };
}
