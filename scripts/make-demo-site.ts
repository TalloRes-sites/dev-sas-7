// Writes the demo restaurant (tests/fixtures.ts) as a site/ folder, so a fresh copy of this repo builds.
// Usage: npx tsx scripts/make-demo-site.ts [outDir=site] [template=klassiek]
// TalloRes overwrites restaurant.json, content.json and assets/ in a target repo.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { DEMO_RESTAURANT, demoContent } from '../tests/fixtures';
import type { Localized, TemplateId } from '../src/lib/types';

/** English and French for the demo texts in tests/fixtures.ts, by Dutch text. */
const TRANSLATIONS: Record<string, Localized> = {
  'Brasserie · Mechelen': { en: 'Brasserie · Mechelen', fr: 'Brasserie · Malines' },
  'Seizoenskeuken in het hart van Mechelen': { en: 'Seasonal cooking in the heart of Mechelen', fr: 'Cuisine de saison au cœur de Malines' },
  'Een brasserie zoals het hoort': { en: 'A brasserie as it should be', fr: 'Une brasserie comme il se doit' },
  'Sinds 2014 koken we met wat het seizoen en de boeren uit de streek ons brengen. Eerlijke Belgische klassiekers, een goed glas wijn en tijd om te tafelen.': { en: 'Since 2014 we have been cooking with whatever the season and the local farmers bring us. Honest Belgian classics, a good glass of wine and time to linger at the table.', fr: 'Depuis 2014, nous cuisinons avec ce que la saison et les producteurs de la région nous apportent. Des classiques belges authentiques, un bon verre de vin et le temps de profiter de la table.' },
  'Chef Jonas Maes': { en: 'Chef Jonas Maes', fr: 'Chef Jonas Maes' },
  'Zaal met gedekte tafels': { en: 'Dining room with laid tables', fr: 'Salle avec tables dressées' },
  'Chef Jonas Maes in de keuken': { en: 'Chef Jonas Maes in the kitchen', fr: 'Le chef Jonas Maes en cuisine' },
  'Gerecht': { en: 'Dish', fr: 'Plat' },
  'Terras': { en: 'Terrace', fr: 'Terrasse' },
  'Bar': { en: 'Bar', fr: 'Bar' },
  'Wijn': { en: 'Wine', fr: 'Vin' },
  'Dessert': { en: 'Dessert', fr: 'Dessert' },
  'Zaal': { en: 'Dining room', fr: 'Salle' },
  'À la carte': { en: 'À la carte', fr: 'À la carte' },
  'Lunchmenu': { en: 'Lunch menu', fr: 'Menu du midi' },
  'Dinsdag tot vrijdag': { en: 'Tuesday to Friday', fr: 'Du mardi au vendredi' },
  'Wijnkaart': { en: 'Wine list', fr: 'Carte des vins' },
  'Brasserie Lindeboom · Brasserie in Mechelen': { en: 'Brasserie Lindeboom · Brasserie in Mechelen', fr: 'Brasserie Lindeboom · Brasserie à Malines' },
  'Seizoenskeuken en Belgische klassiekers in Mechelen. Reserveer online een tafel.': { en: 'Seasonal cooking and Belgian classics in Mechelen. Book a table online.', fr: 'Cuisine de saison et classiques belges à Malines. Réservez une table en ligne.' },
};
const translate = (v: Localized): Localized => ({ ...v, ...TRANSLATIONS[v.nl ?? ''] });

const out = resolve(process.argv[2] ?? 'site');
const template = (process.argv[3] ?? 'klassiek') as TemplateId;
mkdirSync(join(out, 'assets'), { recursive: true });

async function photo(file: string, label: string, bg: string, fg: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="100%" height="100%" fill="${bg}"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="64" fill="${fg}">${label}</text></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toFile(join(out, 'assets', file));
  return `assets/${file}`;
}

/** Smallest valid one-page PDF with a line of text. */
function pdf(title: string): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 28 Tf 72 760 Td (${title.replace(/[()\\]/g, '')}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const c = demoContent(template);
c.heroPhoto = { ...c.heroPhoto!, url: await photo('hero.jpg', 'Hoofdfoto', '#6b5040', '#f1e6d8') };
c.aboutPhoto = { ...c.aboutPhoto!, url: await photo('about.jpg', 'Chef', '#d8cfc2', '#6b5a50') };
c.gallery = await Promise.all(c.gallery.map(async (p, i) => ({ ...p, url: await photo(`gallery-${i + 1}.jpg`, p.alt.nl ?? '', '#d8cfc2', '#6b5a50') })));
for (const m of c.menus) {
  const file = `menu-${m.id}.pdf`;
  writeFileSync(join(out, 'assets', file), pdf(m.name.nl ?? m.id));
  m.url = `assets/${file}`;
}

for (const f of ['overline', 'tagline', 'aboutTitle', 'aboutText', 'chef'] as const) c.fields[f] = translate(c.fields[f]);
for (const p of [c.heroPhoto, c.aboutPhoto, ...c.gallery]) p.alt = translate(p.alt);
for (const m of c.menus) Object.assign(m, { name: translate(m.name), description: translate(m.description) });
c.seo = { title: translate(c.seo.title), description: translate(c.seo.description) };

writeFileSync(join(out, 'restaurant.json'), JSON.stringify(DEMO_RESTAURANT, null, 2) + '\n');
writeFileSync(join(out, 'content.json'), JSON.stringify(c, null, 2) + '\n');
console.log(`Demo site written to ${out} (template ${template}).`);
