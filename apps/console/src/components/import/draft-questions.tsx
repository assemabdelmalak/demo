'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';

import {
  CURRENCIES,
  type Currency,
  type ImportDraftChange,
  type ImportDraftView,
} from '@radd/shared';
import { Chip } from '@radd/ui';

import { formatNumber } from '@/lib/numbers';

type Answers = Omit<Extract<ImportDraftChange, { kind: 'answers' }>, 'kind'>;

/**
 * What the whole menu is asked once (ADR-078): the currency, whether three zeros are left out, whether to
 * convert. An answer can be changed as long as the draft is open; every price that follows from it changes too.
 */
export function DraftQuestions({
  questions: { currency, thousands, convert },
  base,
  saving,
  onAnswer,
}: {
  questions: ImportDraftView['questions'];
  /** The restaurant's currency. */
  base: Currency;
  saving: boolean;
  onAnswer: (answers: Answers) => void;
}) {
  const t = useTranslations('imports.review.questions');
  const tCurrency = useTranslations('currency');
  const locale = useLocale();
  const id = useId();
  if (!currency && !thousands && !convert) return null;
  const yesNo = (key: 'thousands' | 'convert', answer: boolean | null) =>
    [true, false].map((value) => ({
      label: t(`${key}.${value ? 'yes' : 'no'}`),
      chosen: answer === value,
      choose: () => {
        onAnswer({ [key]: value });
      },
    }));

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex max-w-3xl flex-col gap-4 rounded-card border border-border bg-card p-4"
    >
      <h3 id={`${id}-title`} className="text-body font-semibold">
        {t('title')}
      </h3>
      {currency ? (
        <Question
          text={t('currency.ask', { count: currency.prices })}
          saving={saving}
          answers={CURRENCIES.map((value) => ({
            label: tCurrency(value),
            chosen: currency.answer === value,
            choose: () => {
              onAnswer({ currency: value });
            },
          }))}
        />
      ) : null}
      {thousands ? (
        <Question
          text={t('thousands.ask', { count: thousands.prices })}
          saving={saving}
          answers={yesNo('thousands', thousands.answer)}
        />
      ) : null}
      {convert ? (
        <Question
          text={t('convert.ask', {
            count: convert.prices,
            from: tCurrency(convert.from),
            to: tCurrency(base),
            rate: formatNumber(convert.lbpPerUsd, locale),
          })}
          saving={saving}
          answers={yesNo('convert', convert.answer)}
        />
      ) : null}
    </section>
  );
}

function Question({
  text,
  answers,
  saving,
}: {
  text: ReactNode;
  answers: { label: string; chosen: boolean; choose: () => void }[];
  saving: boolean;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-small">
        {text}
      </p>
      <div className="flex flex-wrap gap-2">
        {answers.map(({ label, chosen, choose }) => (
          <Chip
            key={label}
            selected={chosen}
            aria-disabled={saving}
            onClick={() => {
              if (!saving && !chosen) choose();
            }}
          >
            {label}
          </Chip>
        ))}
      </div>
    </div>
  );
}
