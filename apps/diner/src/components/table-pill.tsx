'use client';

import { useTranslations } from 'next-intl';

import { cn, readableOn } from '@radd/ui';

/** One person as the pill shows them: a colour and a first letter (or their emoji). */
export interface PillPerson {
  color: string;
  initial: string;
}

/** At most this many avatars; the rest are counted ("+3", UX §6.5). */
const MAX_AVATARS = 5;

/**
 * The table's pill on a table's menu (GROUP_ORDERING §4.1, P4-T02.b): "Table 5 · 3 people" with
 * the people's colours, and what the phone can do next ("Join", "Waiting…"). Before joining the
 * pill knows colours and first letters only (ADR-059). A button when `onPress` is given; the
 * avatars are decoration, since the words already say how many people there are.
 */
export function TablePill({
  label,
  people,
  action,
  onPress,
  state,
}: {
  label: string;
  people: readonly PillPerson[];
  /** The short line under the table's name ("Join table", "You're in as Rami"). */
  action: string | null;
  onPress?: () => void;
  /** For tests: where the join stands. */
  state: string;
}) {
  const t = useTranslations('table');
  const shown = people.slice(0, MAX_AVATARS);
  const more = people.length - shown.length;
  const content = (
    <>
      {shown.length > 0 ? (
        <span className="flex shrink-0 -space-x-2 rtl:space-x-reverse" aria-hidden>
          {shown.map((person, index) => (
            <span
              key={index}
              className="inline-flex size-7 items-center justify-center rounded-full border-2 border-surface text-caption font-semibold"
              style={{ backgroundColor: person.color, color: safeText(person.color) }}
            >
              {person.initial}
            </span>
          ))}
          {more > 0 ? (
            <span className="inline-flex size-7 items-center justify-center rounded-full border-2 border-surface bg-line text-caption font-semibold text-ink">
              +{more}
            </span>
          ) : null}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col text-start">
        <span className="text-small font-semibold">
          {t('pill', { label, count: people.length, n: String(people.length) })}
        </span>
        {action ? <span className="text-caption text-muted">{action}</span> : null}
      </span>
    </>
  );
  const className =
    'inline-flex min-h-11 max-w-full items-center gap-3 rounded-chip border border-line bg-surface px-3 py-1.5';
  return onPress ? (
    <button
      type="button"
      className={cn(className, 'hover:bg-line/40')}
      onClick={onPress}
      data-testid="table-pill"
      data-join={state}
      data-count={people.length}
    >
      {content}
    </button>
  ) : (
    <div
      className={className}
      data-testid="table-pill"
      data-join={state}
      data-count={people.length}
    >
      {content}
    </div>
  );
}

/** Black or white initials on a person's colour; a colour that is not `#rrggbb` gets white. */
function safeText(color: string): string {
  try {
    return readableOn(color);
  } catch {
    return '#ffffff';
  }
}
