// The texts each template needs, with example copy in nl/en/fr (src/templates/<id>/translations.json).
// Only the keys are used, to find missing translations in content.json. The site never shows these texts.
// The preview Worker uses this too, so nothing here may import node:fs.
import bold from '../templates/bold/translations.json';
import cafe from '../templates/cafe/translations.json';
import klassiek from '../templates/klassiek/translations.json';
import minimal from '../templates/minimal/translations.json';
import trattoria from '../templates/trattoria/translations.json';
import type { FieldKey, Lang, Localized, TemplateId } from './types';

export interface TemplateTranslations {
  fields: Partial<Record<FieldKey, Localized>>;
  /** One text per language, or seven for `days`. */
  labels: Record<string, Partial<Record<Lang, string | string[]>>>;
}

export const TEMPLATE_TRANSLATIONS: Record<TemplateId, TemplateTranslations> = { klassiek, minimal, bold, trattoria, cafe };
