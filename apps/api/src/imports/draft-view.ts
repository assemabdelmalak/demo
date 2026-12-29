import { type ImportDraftRow, type ImportReadingRow } from '@radd/db';
import {
  draftDishes,
  draftDishesToCheck,
  type ImportDraft,
  type ImportDraftView,
  importDraftViewSchema,
  importedPageSchema,
  type ImportPageFlag,
  importQuestions,
  stillMissed,
} from '@radd/shared';

/** What these ask is asked once for the whole menu (`questions`). */
const ASKED_ONCE: readonly ImportPageFlag[] = ['currency_unknown', 'maybe_thousands'];

/** The draft as the review shows it. `draft` is settled for the restaurant as it is now. */
export function toDraftView(
  importId: string,
  { status, version }: Pick<ImportDraftRow, 'status' | 'version'>,
  draft: ImportDraft,
  {
    readings,
    lbpPerUsd,
    missingTexts,
  }: { readings: readonly ImportReadingRow[]; lbpPerUsd: number; missingTexts: number },
): ImportDraftView {
  const questions = importQuestions(draft);
  const dishes = draftDishes(draft);
  const count = (decision: string) => dishes.filter((dish) => dish.decision === decision).length;
  return importDraftViewSchema.parse({
    importId,
    status,
    version,
    currency: draft.currency,
    questions: {
      ...questions,
      // The rate of the answer, or the one a yes would take now.
      convert: questions.convert && {
        ...questions.convert,
        lbpPerUsd: draft.rate?.lbpPerUsd ?? lbpPerUsd,
      },
    },
    summary: {
      dishes: dishes.length,
      accepted: count('accepted'),
      leftOut: count('left_out'),
      pending: count('pending'),
      flagged: dishes.filter(({ decision, flags }) => decision === 'pending' && flags.length > 0)
        .length,
    },
    translation: { missing: missingTexts, failure: draft.translationFailure },
    suggestions: { missing: draftDishesToCheck(draft).length, failure: draft.suggestionFailure },
    pages: readings.flatMap(({ id, result }, index) => {
      if (!(id in draft.readings) || result === null) return [];
      const page = importedPageSchema.parse(result);
      const missed = stillMissed(draft, id, page.missed);
      const settled = (flag: ImportPageFlag) =>
        ASKED_ONCE.includes(flag) || (flag === 'dish_missed' && missed.length === 0);
      return {
        id,
        number: index + 1,
        flags: page.flags.filter((flag) => !settled(flag)),
        priceNotes: page.priceNotes,
        missed,
        unreadLines: page.unreadLines,
      };
    }),
    categories: draft.categories,
  });
}
