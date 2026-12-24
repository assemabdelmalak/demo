'use client';

import { type ReactNode, useId, useState } from 'react';

import { Button } from '@radd/ui';

/**
 * A step that asks before it acts: the button, then the question with its two answers in place
 * (no second sheet over the Table sheet). `onConfirm` answers null once it is done, else why it
 * did not go through, in the reader's words.
 */
export function Confirming({
  button,
  title,
  body,
  confirm,
  cancel,
  testId,
  onConfirm,
  tone = 'danger',
  disabled = false,
  describedBy,
}: {
  button: string;
  title: string;
  body: ReactNode;
  confirm: string;
  cancel: string;
  testId: string;
  onConfirm: () => Promise<string | null>;
  /** `primary` for a step the table came for; `danger` for one that takes something away. */
  tone?: 'danger' | 'primary';
  disabled?: boolean;
  /** The ID of the words that say why the button is off. */
  describedBy?: string | undefined;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const titleId = useId();
  if (!asking) {
    return (
      <Button
        type="button"
        variant={tone === 'primary' ? 'primary' : 'secondary'}
        size={tone === 'primary' ? 'md' : 'sm'}
        className={tone === 'primary' ? undefined : 'self-start'}
        disabled={disabled}
        aria-describedby={describedBy}
        data-testid={testId}
        onClick={() => {
          setAsking(true);
          setFailed(null);
        }}
      >
        {button}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="flex flex-col gap-2 rounded-image border border-line p-3"
      data-testid={`${testId}-confirm`}
    >
      <p id={titleId} className="text-body font-semibold">
        {title}
      </p>
      <div className="flex flex-col gap-1 text-small text-muted">{body}</div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={tone}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(null);
            void onConfirm().then((problem) => {
              setBusy(false);
              if (problem === null) setAsking(false);
              else setFailed(problem);
            });
          }}
        >
          {confirm}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setAsking(false);
          }}
        >
          {cancel}
        </Button>
      </div>
      {failed ? (
        <p
          role="alert"
          className="text-caption font-semibold text-danger-text"
          data-testid={`${testId}-problem`}
        >
          {failed}
        </p>
      ) : null}
    </div>
  );
}
