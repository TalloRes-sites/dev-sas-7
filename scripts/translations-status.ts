// Lists the texts that site/content.json does not have in every published language.
//
//   npm run translations:status            human-readable report
//   npm run translations:status -- --json  machine-readable list (path, lang, source, limit)
//
// Exit code 0 always: this is a report, `npm run verify -- --strict` is the gate.
import { loadSite } from '../src/lib/site-data';

const { issues, content } = loadSite();
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(issues, null, 2));
} else if (!issues.length) {
  console.log(`All texts are translated for ${content.languages.join(', ')}.`);
} else {
  console.log(`Main language: ${content.languages[0]}. Published: ${content.languages.join(', ')}.`);
  console.log(`${issues.length} missing. Add them to content.json in TalloRes.\n`);
  for (const i of issues) {
    console.log(`[missing] ${i.lang}  ${i.path}${i.limit ? `  (max ${i.limit})` : ''}`);
    console.log(`         ${JSON.stringify(i.source)}`);
  }
}
