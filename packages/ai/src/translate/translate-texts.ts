import {
  type GlossaryTerm,
  type Locale,
  LOCALES,
  type LocalizedText,
  type TextToTranslate,
  type TranslatedText,
} from '@radd/shared';
import { nameLetters, normalizeSearchText } from '@radd/shared/search';

import {
  type AiCall,
  type AiFailure,
  Asker,
  type AskerOptions,
  eachBatch,
  failed,
} from '../client/ask.js';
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

/** The same words of the same kind are asked for once: "Lemon", "Small". */
const keyOf = ({ kind, source, max }: TextToTranslate) =>
  JSON.stringify([kind, max, LOCALES.map((locale) => source[locale] ?? '')]);

/**
 * The glossary, its words made comparable once: doing that for every text of a menu held the worker up for
 * many seconds (security review of Phase 6).
 */
class Glossary {
  /** The first entry with these letters in this language. */
  private readonly byLetters = new Map<string, number>();
  private readonly normalized: string[][];

  constructor(private readonly terms: readonly GlossaryTerm[]) {
    this.normalized = terms.map(({ term }) => Object.values(term).map(normalizeSearchText));
    terms.forEach(({ term }, index) => {
      for (const locale of LOCALES) {
        const letters = nameLetters(term[locale] ?? '');
        const key = `${locale}:${letters}`;
        if (letters !== '' && !this.byLetters.has(key)) this.byLetters.set(key, index);
      }
    });
  }

  /** What the glossary itself says about a text that is one of its words. */
  says({ source, into }: TextToTranslate): LocalizedText {
    const found = LOCALES.flatMap(
      (locale) => this.byLetters.get(`${locale}:${nameLetters(source[locale] ?? '')}`) ?? [],
    );
    const entry = this.terms[Math.min(...found)];
    if (!entry) return {};
    return Object.fromEntries(
      into.flatMap((locale) => {
        const text = entry.term[locale];
        return text === undefined ? [] : [[locale, text]];
      }),
    );
  }

  /** The words of the glossary that these texts use. */
  usedIn(questions: readonly TextQuestion[]): GlossaryTerm[] {
    const words = normalizeSearchText(
      questions.flatMap(({ text }) => Object.values(text)).join('\n'),
    );
    return this.terms.filter((_, index) =>
      this.normalized[index]?.some((text) => words.includes(text)),
    );
  }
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

/**
 * Translates texts of a menu (ADR-079): the owner's glossary first, then the model in a few requests,
 * each answer checked by code. What the owner wrote about an allergen ("nut-free") is never sent: AI
 * does not put such a promise into other words. A part that fails leaves the rest usable.
 */
export async function translateTexts<Place>(
  options: TranslateOptions<Place>,
): Promise<TranslationOutcome<Place>> {
  const { texts } = options;
  const glossary = new Glossary(options.glossary);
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
    for (const [locale, own] of Object.entries(glossary.says(text))) {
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
  const failure = await eachBatch(batches, async (batch) => {
    const asked = await asker.ask(
      'translate',
      TRANSLATE_SYSTEM,
      [{ type: 'text', text: translateRequest(batch, glossary.usedIn(batch)) }],
      translationAnswer,
    );
    if ('error' in asked) return failed(asked.error);
    const wanted = new Map(batch.map(({ id, into }) => [id, into]));
    for (const { id, lang, text } of asked.data.translations) {
      const one = byId.get(id);
      if (one && wanted.get(id)?.includes(lang)) keep(one.key, one.text, lang, text);
    }
    return null;
  });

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
