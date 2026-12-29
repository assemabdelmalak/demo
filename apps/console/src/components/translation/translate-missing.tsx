'use client';

import { Languages } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';

import { type MenuPart } from '@radd/shared';
import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
} from '@radd/ui';

import { useMenuTranslation } from './menu-translation';

import { type Failure, failureMessage, isCode } from '@/lib/auth-errors';
import { translationGaps } from '@/lib/translations';

/**
 * "Translate missing" (P6-T04.b, ADR-079), for the whole menu, a category or a dish. AI fills only what is
 * empty. Descriptions and ingredients of dishes with confirmed allergens are asked for on their own,
 * after a question that says how many dishes will need confirming again, and only for those dishes.
 */
export function TranslateMissing({
  place,
  part = {},
  blocked = null,
}: {
  /** Names this place on the page, so that the answer shows where it was asked for. */
  place: string;
  part?: MenuPart;
  /** Why it cannot be asked now. */
  blocked?: string | null;
}) {
  const t = useTranslations('translation.missing');
  const tFailure = useTranslations('translationFailure');
  const tErrors = useTranslations('errors');
  const { draft, running, outcome, translate } = useMenuTranslation();
  const [asking, setAsking] = useState<string[] | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const confirmed = useRef(false);
  const hintId = useId();
  if (draft.enabledLocales.length < 2) return null;

  const { texts, waiting } = translationGaps(draft, part);
  const here = running === place;
  const own = outcome?.place === place ? outcome : null;
  const disabled = running !== null || blocked !== null;
  const reason = blocked ?? (running !== null && !here ? t('elsewhere') : null);

  const ask = (itemsToConfirmAgain?: string[]) => {
    if (disabled) return;
    // The button may be gone once nothing is missing: what came of it is read here.
    status.current?.focus();
    void (itemsToConfirmAgain
      ? translate(place, { itemIds: itemsToConfirmAgain }, true)
      : translate(place, part));
  };
  const failureText = (failure: Failure): string => {
    if (isCode(failure, 'AI_DISABLED')) return tFailure('ai_off');
    if (isCode(failure, 'TRANSLATION_IN_PROGRESS')) return t('inProgress');
    const { key, values } = failureMessage(failure);
    return tErrors(key, values);
  };
  const faded = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

  return (
    <div className="flex flex-col gap-3" data-testid="translate-missing">
      {texts > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-small">{t('count', { count: texts })}</p>
          <Button
            type="button"
            variant="secondary"
            className={`self-start ${faded}`}
            aria-disabled={disabled}
            aria-describedby={hintId}
            onClick={() => {
              ask();
            }}
          >
            <Languages aria-hidden="true" />
            {t('action')}
          </Button>
          <p id={hintId} className="text-small text-muted">
            {reason ?? t('hint')}
          </p>
        </div>
      ) : waiting.length === 0 ? (
        <p className="text-small text-muted">{t('none')}</p>
      ) : null}
      {waiting.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-small">{t('waiting', { count: waiting.length })}</p>
          <Button
            type="button"
            variant="secondary"
            className={`self-start ${faded}`}
            aria-disabled={disabled}
            onClick={() => {
              if (!disabled) setAsking(waiting);
            }}
          >
            {t('waitingAction')}
          </Button>
          {texts === 0 && reason ? <p className="text-small text-muted">{reason}</p> : null}
        </div>
      ) : null}
      <div
        ref={status}
        tabIndex={-1}
        role="status"
        className="flex flex-col gap-2 text-small outline-none"
      >
        {here ? <p>{t('running')}</p> : null}
        {own &&
        'result' in own &&
        (own.result.translated > 0 || (own.result.left === 0 && !own.result.failure)) ? (
          <p>{t('done', { count: own.result.translated })}</p>
        ) : null}
      </div>
      {own && 'failure' in own ? <Alert tone="info">{failureText(own.failure)}</Alert> : null}
      {own && 'result' in own && (own.result.left > 0 || own.result.failure) ? (
        <Alert tone="info">
          {own.result.left > 0 ? `${t('left', { count: own.result.left })} ` : null}
          {own.result.failure ? tFailure(own.result.failure) : t('leftWhy')}
        </Alert>
      ) : null}

      <AlertDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (!confirmed.current) return;
            confirmed.current = false;
            event.preventDefault();
            status.current?.focus();
          }}
        >
          <AlertDialogTitle>{t('confirmTitle', { count: asking?.length ?? 0 })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('confirmDescription', { count: asking?.length ?? 0 })}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('confirmCancel')}</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                const items = asking;
                if (!items) return;
                confirmed.current = true;
                setAsking(null);
                ask(items);
              }}
            >
              {t('confirmAction')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
