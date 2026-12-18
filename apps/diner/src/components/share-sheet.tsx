'use client';

import { useTranslations } from 'next-intl';
import { type SubmitEvent, useState } from 'react';

import { MAX_SHARE_WEIGHT, type SessionItemView, type SessionStateParticipant } from '@radd/shared';
import { Button, readableOn, Sheet, SheetContent, SheetDescription, SheetTitle } from '@radd/ui';

import {
  initialChoice,
  isChosen,
  previewParts,
  setCustom,
  setWeight,
  type ShareChoice,
  type ShareProblem,
  sharesToSend,
  toggle,
} from '@/lib/share-draft';
import { type ShareAnswer } from '@/lib/table-order';

/** A person's colour with their first letter (or emoji) on it, as the table's pill draws them. */
export function PersonDot({ color, initial }: { color: string; initial: string }) {
  let text = '#ffffff';
  try {
    text = readableOn(color);
  } catch {
    // A colour that is not `#rrggbb` keeps white letters.
  }
  return (
    <span
      aria-hidden
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-surface text-caption font-semibold"
      style={{ backgroundColor: color, color: text }}
    >
      {initial}
    </span>
  );
}

export interface SharePerson extends Pick<SessionStateParticipant, 'id' | 'displayName' | 'color'> {
  initial: string;
}

/**
 * "Share with…" (P4-T06, GROUP_ORDERING §5.2, UX §6.5): the owner of a draft picks who shares it,
 * in equal parts or, with "Custom portions", whole portions from 1 to 20 each, and sees each
 * person's part as it will be ("⅓"). The owner is always in. Saving with nobody else chosen, or
 * **Stop sharing**, makes the line theirs alone again. Only the line's owner gets this sheet: a
 * sharer cannot take themselves off (they ask the owner, or staff). Mount it only while open, so
 * it starts from the line's split as it is each time.
 */
export function ShareSheet({
  open,
  onOpenChange,
  item,
  dishName,
  people,
  meId,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: Pick<SessionItemView, 'id' | 'participantId' | 'shares'>;
  dishName: string;
  /** Everyone active at the table, in the order they joined. */
  people: readonly SharePerson[];
  meId: string;
  onSave: (shares: ReturnType<typeof sharesToSend>) => Promise<ShareAnswer>;
}) {
  const t = useTranslations('table.share');
  const [choice, setChoice] = useState<ShareChoice>(() =>
    initialChoice(item, new Set(people.map((person) => person.id))),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ShareProblem | null>(null);
  const parts = previewParts(choice);
  const others = people.filter((person) => person.id !== meId);
  const shared = item.shares.length > 0;

  const save = async (shares: ReturnType<typeof sharesToSend>) => {
    setBusy(true);
    setProblem(null);
    const answer = await onSave(shares);
    setBusy(false);
    if (answer.ok) onOpenChange(false);
    else setProblem(answer.problem);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save(sharesToSend(choice));
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-md" data-testid="share-sheet">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="flex flex-col gap-1">
            <SheetTitle>{t('title', { name: dishName })}</SheetTitle>
            <SheetDescription className="text-small text-muted">
              {t('description')}
            </SheetDescription>
          </div>
          <fieldset className="flex flex-col" data-testid="share-people">
            <legend className="sr-only">{t('people')}</legend>
            {people.map((person) => {
              const isOwner = person.id === choice.ownerId;
              const chosen = isChosen(choice, person.id);
              const name =
                person.id === meId ? t('you', { name: person.displayName }) : person.displayName;
              return (
                <div
                  key={person.id}
                  className="flex min-h-11 items-center justify-between gap-3 py-1"
                  data-testid="share-person"
                  data-participant-id={person.id}
                >
                  <label className="flex min-w-0 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={chosen}
                      disabled={isOwner || busy}
                      onChange={() => {
                        setChoice((current) => toggle(current, person.id));
                      }}
                    />
                    <PersonDot color={person.color} initial={person.initial} />
                    <span className="flex min-w-0 flex-col">
                      <bdi className="truncate text-body">{name}</bdi>
                      {isOwner ? (
                        <span className="text-caption text-muted">{t('alwaysIn')}</span>
                      ) : null}
                    </span>
                  </label>
                  <span className="flex shrink-0 items-center gap-2">
                    {chosen && choice.custom ? (
                      <Portions
                        name={person.displayName}
                        weight={choice.chosen[person.id] ?? 1}
                        disabled={busy}
                        onChange={(weight) => {
                          setChoice((current) => setWeight(current, person.id, weight));
                        }}
                      />
                    ) : null}
                    {chosen ? (
                      <span
                        className="min-w-10 text-end text-body font-semibold tabular-nums"
                        data-testid="share-part"
                        aria-label={t('partLabel', {
                          name: person.displayName,
                          part: parts[person.id] ?? '',
                        })}
                      >
                        <bdi dir="ltr">{parts[person.id]}</bdi>
                      </span>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </fieldset>
          {others.length === 0 ? (
            <p className="text-small text-muted" data-testid="share-nobody">
              {t('nobody')}
            </p>
          ) : (
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                className="size-5 shrink-0 accent-primary"
                checked={choice.custom}
                disabled={busy}
                data-testid="share-custom"
                onChange={(event) => {
                  const custom = event.target.checked;
                  setChoice((current) => setCustom(current, custom));
                }}
              />
              <span className="text-body">{t('custom')}</span>
            </label>
          )}
          {problem ? (
            <p
              role="alert"
              className="text-small font-semibold text-danger-text"
              data-testid="share-problem"
            >
              {t(`problem.${problem}`)}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={busy || others.length === 0} data-testid="share-save">
              {t('save')}
            </Button>
            {shared ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                data-testid="share-stop"
                onClick={() => void save([])}
              >
                {t('stop')}
              </Button>
            ) : null}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** "Custom portions" for one person: − 2 +, from 1 to 20. */
function Portions({
  name,
  weight,
  disabled,
  onChange,
}: {
  name: string;
  weight: number;
  disabled: boolean;
  onChange: (weight: number) => void;
}) {
  const t = useTranslations('table.share');
  return (
    <span role="group" aria-label={t('portions', { name })} className="flex items-center gap-1">
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={t('less', { name })}
        disabled={disabled || weight <= 1}
        onClick={() => {
          onChange(weight - 1);
        }}
      >
        <span aria-hidden>−</span>
      </Button>
      <output
        className="min-w-6 text-center text-body font-semibold tabular-nums"
        data-testid="share-weight"
      >
        {weight}
      </output>
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={t('more', { name })}
        disabled={disabled || weight >= MAX_SHARE_WEIGHT}
        onClick={() => {
          onChange(weight + 1);
        }}
      >
        <span aria-hidden>+</span>
      </Button>
    </span>
  );
}
