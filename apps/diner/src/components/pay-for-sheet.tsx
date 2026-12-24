'use client';

import { useTranslations } from 'next-intl';
import { type SubmitEvent, useState } from 'react';

import { type PaymentMethod, type PaymentNote } from '@radd/shared';
import { Button, Price, Sheet, SheetContent, SheetDescription, SheetTitle } from '@radd/ui';

import { PersonDot } from '@/components/share-sheet';
import { type BillCard, type BillMoney } from '@/lib/table-bill';

/** How a person may say they will pay, in the order offered. Staff record any other way. */
const METHOD_HINTS = [
  'cash_usd',
  'cash_lbp',
  'card',
  'whish',
  'omt',
] as const satisfies PaymentMethod[];

export interface PayForPerson {
  card: BillCard;
  name: string;
  color: string;
  initial: string;
}

/**
 * "I'll pay for…" (P5-T02.b, ADR-071, GROUP_ORDERING §8): who this person pays for, themselves
 * included, and how, if they already know. It tells the table and staff; nothing is paid by it.
 * It lists the people who still owe something, with what each owes, and what the chosen owe
 * together. Mount it only while open, so it starts from the person's note as it is each time.
 */
export function PayForSheet({
  onOpenChange,
  people,
  meId,
  note,
  money,
  onSave,
}: {
  onOpenChange: (open: boolean) => void;
  /** Everyone who still owes something, this person first. */
  people: readonly PayForPerson[];
  meId: string;
  /** This person's note as it stands. */
  note: PaymentNote | null;
  money: BillMoney;
  /** Answers null once the note is kept, else why it was not, in the reader's words. */
  onSave: (participantIds: string[], method: PaymentMethod | null) => Promise<string | null>;
}) {
  const t = useTranslations('table.bill.payFor');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(note ? note.forParticipantIds : [meId]),
  );
  const [method, setMethod] = useState<PaymentMethod | null>(note?.methodHint ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Someone paid for meanwhile is no longer listed, so they are not in what is sent either.
  const chosen = people.filter(({ card }) => ticked.has(card.card.participantId));
  const due = money.dueOf(chosen.map(({ card }) => card));

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const refused = await onSave(
      chosen.map(({ card }) => card.card.participantId),
      method,
    );
    setBusy(false);
    if (refused === null) onOpenChange(false);
    else setProblem(refused);
  };

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-md" data-testid="pay-for-sheet">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1">
            <SheetTitle>{t('title')}</SheetTitle>
            <SheetDescription className="text-small text-muted">
              {t('description')}
            </SheetDescription>
          </div>
          <fieldset className="flex flex-col">
            <legend className="sr-only">{t('people')}</legend>
            {people.map(({ card, name, color, initial }) => {
              const id = card.card.participantId;
              return (
                <label
                  key={id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 py-1"
                  data-testid="pay-for-person"
                  data-participant-id={id}
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={ticked.has(id)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = new Set(ticked);
                      if (event.target.checked) next.add(id);
                      else next.delete(id);
                      setTicked(next);
                    }}
                  />
                  <PersonDot color={color} initial={initial} />
                  <bdi className="min-w-0 flex-1 truncate text-body">{name}</bdi>
                  <bdi className="text-small font-semibold tabular-nums">
                    {money.base(card.card.dueMinor)}
                  </bdi>
                </label>
              );
            })}
          </fieldset>
          <div
            className="flex items-start justify-between gap-3 border-t border-line pt-3"
            aria-live="polite"
            data-testid="pay-for-total"
          >
            <span className="text-body font-semibold">{t('total')}</span>
            <Price primary={due.primary} secondary={due.secondary} />
          </div>
          <fieldset className="flex flex-col">
            <legend className="mb-1 text-body font-semibold">{t('how')}</legend>
            {[null, ...METHOD_HINTS].map((option) => (
              <label
                key={option ?? 'unsure'}
                className="flex min-h-11 cursor-pointer items-center gap-3 py-1"
              >
                <input
                  type="radio"
                  name="pay-for-method"
                  value={option ?? ''}
                  className="size-5 shrink-0 accent-primary"
                  checked={method === option}
                  disabled={busy}
                  onChange={() => {
                    setMethod(option);
                  }}
                />
                <span className="text-body">
                  {option === null ? t('unsure') : t(`method.${option}`)}
                </span>
              </label>
            ))}
          </fieldset>
          {problem ? (
            <p
              role="alert"
              className="text-small font-semibold text-danger-text"
              data-testid="pay-for-problem"
            >
              {problem}
            </p>
          ) : null}
          <Button type="submit" disabled={busy || chosen.length === 0} data-testid="pay-for-save">
            {t('save')}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
