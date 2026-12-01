// View model for the preview: the same as on the live site, except for the URLs.
import { buildCtx, type Ctx } from '../../src/lib/ctx';
import { withPublishedLanguages } from '../../src/lib/site-model';
import type { Lang, SiteContent } from '../../src/lib/types';
import { PreviewError, type PreviewData } from './data';

export const previewPath = (restaurantId: string, lang: Lang) => `/${restaurantId}/${lang}/`;

/** `draft` replaces the saved content. */
export function previewCtx(restaurantId: string, data: PreviewData, lang: string | undefined, draft?: SiteContent): Ctx {
  const content = withPublishedLanguages(draft ?? data.content);
  const current = content.languages.find((l) => l === lang);
  if (!current) throw new PreviewError(404, 'This language is not on the website');
  const x = buildCtx(data.restaurant, content, current);
  return {
    ...x,
    langs: x.langs.map((l) => ({ ...l, href: previewPath(restaurantId, l.code) })),
    // These PDFs are on the site itself once published, so they are shown inline there.
    menus: x.menus.map((m) => ({ ...m, embed: m.embed || m.url.startsWith(data.assetBase) })),
  };
}
