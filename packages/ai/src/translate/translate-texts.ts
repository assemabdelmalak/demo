import {
  type GlossaryTerm,
  type Locale,
  LOCALES,
  type LocalizedText,
  type TextToTranslate,
  type TranslatedText,
} from '@radd/shared';
import { nameLetters, normalizeSearchText } from '@radd/shared/search';

import { type AiCall, type AiFailure, Asker, type AskerOptions, failed } from '../client/ask.js';
import { TRANSLATE_SYSTEM, translateRequest, type TextQuestion } from '../prompts/translate.v1.js';
import { holdsAllergenClaim } from '../safety/allergen-claims.js';
import { checkTranslation } from './check-translation.js';
import { translationAnswer } from './translation-answer.js';

export interface TranslateOptions<Place> extends AskerOptions {
  texts: readonly TextToTranslate<Place>[];
  glossary: readonly GlossaryTerm[];
}

export interface TranslationOutcome<Place> {
  calls: AiCall[];
  /** Every text with at least one language found; each passed our own checks. */
  translated: TranslatedText<Place>[];
  /** Languages asked for: of these, how many were found. */
  asked: number;
  found: number;
  /** The first thing that stopped a part of it; what else was found counts all the same. */
  failure: AiFailure | null;
}

/** For one request: well inside its room for an answer, the model's thinking included. */
const BATCH_CHARACTERS = 8_000;
const BATCH_ANSWERS = 120;
/** What an entry costs beside its words. */
const ENTRY_CHARACTERS = 40;
const PARALLEL_REQUESTS = 3;

/** The same words of the same kind are asked for once: "Lemon", "Small". */
const keyOf = ({ kind, source, max }: TextToTranslate) =>
  JSON.stringify([kind, max, LOCALES.map((locale) => source[locale] ?? '')]);

/** What the glossary itself says about a text that is one of its words. */
function fromGlossary(
  { source, into }: TextToTranslate,
  glossary: readonly GlossaryTerm[],
): LocalizedText {
  const same = (locale: Locale, term: LocalizedText) => {
    const letters = nameLetters(source[locale] ?? '');
    return letters !== '' && letters === nameLetters(term[locale] ?? '');
  };
  const entry = glossary.find(({ term }) => LOCALES.some((locale) => same(locale, term)));
  if (!entry) return {};
  return Object.fromEntries(
    into.flatMap((locale) => {
      const text = entry.term[locale];
      return text === undefined ? [] : [[locale, text]];
    }),
  );
}

/** The words of the glossary that these texts use. */
function relevantTerms(
  questions: readonly TextQuestion[],
  glossary: readonly GlossaryTerm[],
): GlossaryTerm[] {
  const words = normalizeSearchText(
    questions.flatMap(({ text }) => Object.values(text)).join('\n'),
  );
  return glossary.filter(({ term }) =>
    Object.values(term).some((text) => words.includes(normalizeSearchText(text))),
  );
}

function inBatches(questions: readonly TextQuestion[]): TextQuestion[][] {
  const batches: TextQuestion[][] = [];
  let [characters, answers] = [Infinity, Infinity];
  for (const question of questions) {
    const own =
      question.into.length *
      (Object.values(question.text).reduce((most, text) => Math.max(most, text.length), 0) +
        ENTRY_CHARACTERS);
    if (characters + own > BATCH_CHARACTERS || answers + question.into.length > BATCH_ANSWERS) {
      batches.push([]);
      [characters, answers] = [0, 0];
    }
    batches.at(-1)?.push(question);
    characters += own;
    answers += question.into.length;
  }
  return batches;
}

/** Whether every other request would end the same way. */
const isFinal = (failure: AiFailure) =>
  failure.outcome === 'off' || failure.failure === 'account' || failure.failure === 'unavailable';

/**
 * Translates texts of a menu (ADR-079): the owner's glossary first, then the model in a few requests,
 * each answer checked by code. What the owner wrote about an allergen ("nut-free") is never sent: AI
 * does not put such a promise into other words. A part that fails leaves the rest usable.
 */
export async function translateTexts<Place>(
  options: TranslateOptions<Place>,
): Promise<TranslationOutcome<Place>> {
  const { texts, glossary } = options;
  const asker = new Asker(options);
  const answers = new Map<string, LocalizedText>();
  const open = new Map<string, { text: TextToTranslate; question: TextQuestion }>();

  const keep = (key: string, { source, max }: TextToTranslate, locale: Locale, given: string) => {
    if (answers.get(key)?.[locale] !== undefined) return;
    const checked = checkTranslation(source, locale, given, max);
    if (checked.ok) answers.set(key, { ...answers.get(key), [locale]: checked.text });
  };

  for (const text of texts) {
    const key = keyOf(text);
    for (const [locale, own] of Object.entries(fromGlossary(text, glossary))) {
      keep(key, text, locale as Locale, own);
    }
    if (Object.values(text.source).some(holdsAllergenClaim)) continue;
    const earlier = open.get(key)?.question.into ?? [];
    const into = LOCALES.filter(
      (locale) =>
        earlier.includes(locale) ||
        (text.into.includes(locale) && answers.get(key)?.[locale] === undefined),
    );
    if (into.length === 0) continue;
    open.set(key, {
      text,
      question: {
        id: open.get(key)?.question.id ?? String(open.size + 1),
        kind: text.kind,
        text: text.source,
        into,
        ...(text.about ? { dish: text.about } : {}),
      },
    });
  }

  const byId = new Map([...open].map(([key, { text, question }]) => [question.id, { key, text }]));
  const batches = inBatches([...open.values()].map(({ question }) => question));
  let failure: AiFailure | null = null;
  const work = async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) {
      const asked = await asker.ask(
        'translate',
        TRANSLATE_SYSTEM,
        [{ type: 'text', text: translateRequest(batch, relevantTerms(batch, glossary)) }],
        translationAnswer,
      );
      if ('error' in asked) {
        const problem = failed(asked.error);
        failure ??= problem;
        if (isFinal(problem)) batches.length = 0;
        continue;
      }
      const wanted = new Map(batch.map(({ id, into }) => [id, into]));
      for (const { id, lang, text } of asked.data.translations) {
        const one = byId.get(id);
        if (one && wanted.get(id)?.includes(lang)) keep(one.key, one.text, lang, text);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, work));

  const translated = texts.flatMap((entry): TranslatedText<Place>[] => {
    const answer = answers.get(keyOf(entry)) ?? {};
    const found = Object.fromEntries(
      entry.into.flatMap((locale) =>
        answer[locale] === undefined ? [] : [[locale, answer[locale]]],
      ),
    ) as LocalizedText;
    return Object.keys(found).length > 0 ? [{ entry, found }] : [];
  });
  return {
    calls: asker.calls,
    translated,
    asked: texts.reduce((sum, { into }) => sum + into.length, 0),
    found: translated.reduce((sum, { found }) => sum + Object.keys(found).length, 0),
    failure,
  };
}
