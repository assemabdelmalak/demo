import { type Locale } from '@radd/shared';

import { type LlmRequest } from '../client/llm-client.js';
import { type MockAnswers } from '../client/mock.js';
import { type TextQuestion } from '../prompts/translate.v1.js';
import { type TranslationAnswer } from './translation-answer.js';

/**
 * What the stand-in translates when `AI_PROVIDER=mock`: real words for its own page
 * (`import/stand-in.ts`), and for anything else a text that says it is no translation.
 */
const KNOWN: Readonly<Record<string, string>> = {
  'Chickpeas, tahini and lemon': 'حمّص، طحينة وليمون',
  'خضار، خبز محمّص، دبس رمان': 'Vegetables, toasted bread, pomegranate molasses',
  Chickpeas: 'حمّص حب',
  tahini: 'طحينة',
  lemon: 'ليمون',
  Small: 'صغير',
  Large: 'كبير',
};

/** A, B … Z, AA: a number could look like one that the original does not have. */
const letters = (id: string) => {
  let rest = Number(id);
  let name = '';
  for (; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
};
const SAMPLE: Record<Locale, string> = {
  en: 'Sample translation',
  ar: 'ترجمة تجريبية',
  fr: 'Exemple de traduction',
};

export function questionsIn({ content }: LlmRequest): TextQuestion[] {
  const [part] = content;
  const json =
    part?.type === 'text' ? /<texts>\n(.*)\n<\/texts>/su.exec(part.text)?.[1] : undefined;
  return JSON.parse(json ?? '[]') as TextQuestion[];
}

export const STAND_IN_TRANSLATION: MockAnswers = {
  translate: (request) => ({
    data: {
      translations: questionsIn(request).flatMap(({ id, text, into }) =>
        into.map((lang) => {
          const known = Object.values(text).flatMap((own) => KNOWN[own] ?? [])[0];
          const fits = known !== undefined && /\p{Script=Arabic}/u.test(known) === (lang === 'ar');
          return { id, lang, text: fits ? known : `${SAMPLE[lang]} ${letters(id)}` };
        }),
      ),
    } satisfies TranslationAnswer,
  }),
};
