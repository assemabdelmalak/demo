'use client';

import { Check, Plus, RotateCcw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type RefObject, useRef, useState } from 'react';

import {
  categoriesToName,
  type ImportDraftChange,
  type ImportDraftDish,
  type ImportDraftView,
  type Locale,
} from '@radd/shared';
import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Chip,
  cn,
  useToast,
} from '@radd/ui';

import { AddToMenu, AddToMenuDialog } from './add-to-menu';
import { categoryAnchor, DraftCategoryForm, DraftCategoryHeading } from './draft-category';
import { dishAnchor, DishFlags, DraftDishCard, Printed } from './draft-dish-card';
import { DraftDishForm, type SaveOutcome } from './draft-dish-form';
import { DraftQuestions } from './draft-questions';
import { PageStates } from './import-progress';
import { usePageName } from './page-list';
import { PagePhoto } from './page-photo';
import { ProgressBar } from './progress-bar';
import {
  useApplyImport,
  useEditDraft,
  useImportDraft,
  useShowDraft,
  useTranslateDraft,
} from './use-import-api';
import { useRefocus } from './use-refocus';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { DiscardChangesDialog } from '@/components/unsaved/unsaved-changes';
import { type Failure, failureMessage, isCode } from '@/lib/auth-errors';
import {
  checkDraftDish,
  checkNewDish,
  dishNeeds,
  dishState,
  type DraftDishForm as FormValues,
  draftDishToForm,
  missingDishForm,
  nextWaitingPage,
  pageReview,
  type ReviewRules,
} from '@/lib/import-review';
import { localizedName } from '@/lib/menu-categories';
import {
  type ImportedDishes,
  type ImportPage,
  importRefusal,
  type MenuImport,
} from '@/lib/menu-import';
import { formatNumber } from '@/lib/numbers';

export interface ReviewRestaurant {
  id: string;
  defaultLocale: Locale;
  enabledLocales: readonly string[];
}

interface ReviewProps {
  restaurant: ReviewRestaurant;
  current: MenuImport;
  /** Pages that can still be read today. */
  pagesLeft: number;
  /** The page that shows; kept by the screen, so that reading a page again comes back to it. */
  pageId: string | null;
  onPage: (pageId: string) => void;
  onReadAgain: (page: ImportPage) => void;
  /** A page is being sent to be read again. */
  busy: boolean;
  /** The import moved on: show it. */
  onShow: (next: MenuImport) => void;
  /** Its dishes are on the menu, and it is over. */
  onAdded: (dishes: ImportedDishes) => void;
  /** Says what to do about a refusal, and reads the import again where that helps. */
  onFailed: (failure: Failure) => Promise<void>;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/**
 * Checking an import's draft (P6-T03.b, ADR-078): one page of the menu at a time, its photo beside its
 * dishes. A person corrects and accepts them; clear ones a page at a time, flagged ones one by one, beside
 * what is odd about them. Every tap is saved at once, to the version that shows. Nothing reaches the menu
 * until its button adds the accepted ones, hidden (P6-T03.c).
 */
export function ImportReview(props: ReviewProps) {
  const { restaurant, current, onReadAgain, busy, headingRef } = props;
  const t = useTranslations('imports');
  const query = useImportDraft(restaurant.id, current.id);
  const draft = query.data;
  // Not in the draft at all. One that failed when it was read again still is: its page says so.
  const unread = current.pages.filter(
    ({ id, status }) => status === 'failed' && !draft?.pages.some((page) => page.id === id),
  );

  return (
    <section
      aria-labelledby="import-read"
      className="flex flex-col gap-6"
      data-testid="import-read"
    >
      <div className="flex max-w-3xl flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2
            id="import-read"
            ref={headingRef}
            tabIndex={-1}
            className="text-title font-semibold outline-none"
          >
            {t('review.title')}
          </h2>
          <p className="text-small text-muted">{t('review.intro')}</p>
        </div>
        {draft && unread.length > 0 ? (
          <>
            <Alert tone="info">{t('progress.failedPages', { count: unread.length })}</Alert>
            <PageStates pages={unread} onReadAgain={onReadAgain} disabled={busy} />
          </>
        ) : null}
        {draft ? null : query.isError ? (
          <Alert tone="danger">
            <p>{t('review.loadFailed')}</p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={() => void query.refetch()}
            >
              {t('review.photo.retry')}
            </Button>
          </Alert>
        ) : (
          <p role="status" className="text-small">
            {t('review.loading')}
          </p>
        )}
      </div>
      {draft ? (
        <DraftReview
          {...props}
          draft={draft}
          reload={async () => {
            await query.refetch();
          }}
        />
      ) : null}
    </section>
  );
}

type Saved = { draft: ImportDraftView } | { failure: Failure | null };

/** What the forms of the review share. */
interface Session {
  draft: ImportDraftView;
  rules: ReviewRules;
  restaurant: ReviewRestaurant;
  saving: boolean;
  save: (change: ImportDraftChange) => Promise<Saved>;
  /** Tells a screen reader what came of it. */
  say: (text: string) => void;
  /** Closes the form, and puts the focus on what it was about. */
  close: (anchor: string | null) => void;
  /** Does it, after asking when something typed would be lost. */
  leave: (action: () => void) => void;
  setDirty: (dirty: boolean) => void;
}

/** What is open to type in: one thing at a time. */
type Editing =
  | { kind: 'dish'; opened: ImportDraftDish; categoryId: string }
  | { kind: 'category'; id: string }
  | { kind: 'missing'; seen: { name: string; price: string } | null };

function DraftReview({
  restaurant,
  current,
  pagesLeft,
  pageId,
  onPage,
  onReadAgain,
  busy,
  onShow,
  onAdded,
  onFailed,
  draft,
  reload,
}: ReviewProps & { draft: ImportDraftView; reload: () => Promise<void> }) {
  const t = useTranslations('imports.review');
  const tImports = useTranslations('imports');
  const tErrors = useTranslations('errors');
  const tTranslation = useTranslations('translationFailure');
  const tSuggestion = useTranslations('suggestionFailure');
  const locale = useLocale();
  const nameFor = usePageName();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const editDraft = useEditDraft(restaurant.id, current.id);
  const translateDraft = useTranslateDraft(restaurant.id, current.id);
  const applyImport = useApplyImport(restaurant.id, current.id);
  const showDraft = useShowDraft(restaurant.id, current.id);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [onlyLook, setOnlyLook] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState('');
  const dirty = useRef(false);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const refocus = useRefocus(list, pageHeading);

  const rules: ReviewRules = {
    currency: draft.currency,
    defaultLocale: restaurant.defaultLocale,
  };
  const [firstPage] = draft.pages;
  const page = draft.pages.find(({ id }) => id === pageId) ?? firstPage;
  const file = current.pages.find(({ id }) => id === page?.id);
  if (!page || !file) return null;

  const pageName = (number: number) => nameFor({ from: number, to: number });
  const { categories, counts } = pageReview(draft, page.id, rules);
  const nextPage = nextWaitingPage(draft, page.id);
  const { summary, translation, suggestions } = draft;
  const count = (value: number) => formatNumber(value, locale);
  const dishName = (dish: ImportDraftDish) =>
    localizedName(dish.name, locale, restaurant.defaultLocale);

  // ── Saving ────────────────────────────────────────────────────────────────────────────────

  /** One change at a time, to the version that shows. */
  const save = async (change: ImportDraftChange): Promise<Saved> => {
    if (savingNow.current) return { failure: null };
    savingNow.current = true;
    setSaving(true);
    const result = await editDraft({ version: draft.version, change });
    savingNow.current = false;
    setSaving(false);
    if (result.ok) {
      showDraft(result.data);
      return { draft: result.data };
    }
    if (isCode(result.failure, 'DRAFT_OUT_OF_DATE')) {
      toast({ title: t('outOfDate'), tone: 'neutral' });
      await reload();
      return { failure: null };
    }
    const refusal = importRefusal(result.failure);
    if (refusal && 'reread' in refusal) {
      await onFailed(result.failure);
      return { failure: null };
    }
    return { failure: signedOut(result.failure) ? null : result.failure };
  };

  const sayFailure = (failure: Failure | null) => {
    if (!failure) return;
    const { key, values } = failureMessage(failure);
    toast({ title: tErrors(key, values), tone: 'danger' });
  };

  const decide = async (dish: ImportDraftDish, decision: ImportDraftDish['decision']) => {
    const place = [...(list.current?.querySelectorAll('[data-dish]') ?? [])].findIndex(
      ({ id }) => id === dishAnchor(dish.id),
    );
    const result = await save({
      kind: 'dish',
      dishId: dish.id,
      decision,
      // The button stands under the reasons to look, and says "I've checked it".
      ...(decision === 'accepted' && dish.flags.length > 0 ? { checked: true } : {}),
    });
    if ('draft' in result) {
      setSaid(t(`said.${decision}`, { name: dishName(dish), count: result.draft.summary.pending }));
    } else sayFailure(result.failure);
    refocus(dishAnchor(dish.id), place);
  };

  const acceptPage = async () => {
    const result = await save({ kind: 'accept_page', pageId: page.id });
    if ('draft' in result) {
      setSaid(
        t('said.page', {
          accepted: result.draft.summary.accepted - summary.accepted,
          count: result.draft.summary.pending,
        }),
      );
    } else sayFailure(result.failure);
    // The button that was pressed has nothing left to accept.
    pageHeading.current?.focus({ preventScroll: true });
  };

  const translate = async () => {
    if (savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    const result = await translateDraft(draft.version);
    savingNow.current = false;
    setSaving(false);
    if (result.ok) {
      if (result.data.status === 'needs_review') await reload();
      onShow(result.data);
    } else if (isCode(result.failure, 'DRAFT_OUT_OF_DATE')) {
      toast({ title: t('outOfDate'), tone: 'neutral' });
      await reload();
    } else await onFailed(result.failure);
  };

  /** The accepted dishes go on the menu, as many as show here. */
  const addToMenu = async () => {
    if (savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    const result = await applyImport({ version: draft.version, dishes: summary.accepted });
    savingNow.current = false;
    setSaving(false);
    setAdding(false);
    if (result.ok) onAdded(result.data);
    else if (isCode(result.failure, 'DRAFT_OUT_OF_DATE')) {
      toast({ title: t('add.changed'), tone: 'neutral' });
      await reload();
    } else await onFailed(result.failure);
  };

  // ── Typing ────────────────────────────────────────────────────────────────────────────────

  /** Does it now, or after asking when a form has changes that are not saved. */
  const leave = (action: () => void) => {
    if (dirty.current) setLeaving(() => action);
    else action();
  };
  const setDirty = (value: boolean) => {
    dirty.current = value;
  };
  const close = (anchor: string | null) => {
    const place = [...(list.current?.querySelectorAll('[data-dish]') ?? [])].findIndex(
      ({ id }) => id === anchor,
    );
    dirty.current = false;
    setEditing(null);
    refocus(anchor, place < 0 ? undefined : place);
  };
  const open = (next: Editing) => {
    leave(() => {
      dirty.current = false;
      setEditing(next);
    });
  };
  const goTo = (id: string, focus: boolean) => {
    if (id === page.id) return;
    leave(() => {
      dirty.current = false;
      setEditing(null);
      onPage(id);
      if (focus) requestAnimationFrame(() => pageHeading.current?.focus());
    });
  };

  /** Opens the form of a category's name, on the first page that has a dish of it. */
  const nameCategory = ({ id, dishes }: ImportDraftView['categories'][number]) => {
    const on = dishes.find(({ decision }) => decision === 'accepted')?.pageId;
    leave(() => {
      dirty.current = false;
      setOnlyLook(false);
      setEditing({ kind: 'category', id });
      if (on !== undefined && on !== page.id) onPage(on);
    });
  };
  const askToAdd = () => {
    leave(() => {
      dirty.current = false;
      setEditing(null);
      setAdding(true);
    });
  };
  const unnamed = categoriesToName(draft.categories, rules.defaultLocale);

  const session: Session = {
    draft,
    rules,
    restaurant,
    saving,
    save,
    say: setSaid,
    close,
    leave,
    setDirty,
  };

  // ── The page ──────────────────────────────────────────────────────────────────────────────

  const shown = categories.flatMap(({ category, dishes }) => {
    const kept = dishes.filter(
      ({ dish, state }) =>
        !onlyLook ||
        state === 'look' ||
        // A dish somebody is typing in stays, whatever becomes of it.
        (editing?.kind === 'dish' && editing.opened.id === dish.id),
    );
    return kept.length > 0 ? [{ category, dishes: kept }] : [];
  });
  const handwritten = page.flags.includes('handwritten');
  const numbers = new Map(draft.pages.map(({ id, number }) => [id, number]));

  return (
    <>
      <div className="flex max-w-3xl flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-small">
            {t('summary', {
              dishes: summary.dishes,
              accepted: count(summary.accepted),
              leftOut: count(summary.leftOut),
              pending: count(summary.pending),
            })}
          </p>
          <ProgressBar
            label={t('progressLabel')}
            fraction={summary.dishes > 0 ? 1 - summary.pending / summary.dishes : 0}
          />
        </div>
        <p role="status" className="sr-only">
          {said}
        </p>
        <AddToMenu
          accepted={summary.accepted}
          pending={summary.pending}
          unnamed={unnamed}
          rules={rules}
          onName={nameCategory}
          onAdd={askToAdd}
        />
        {translation.missing > 0 ? (
          <Alert tone="info">
            <p>{t('translate.missing', { count: translation.missing })}</p>
            {translation.failure ? <p>{tTranslation(translation.failure)}</p> : null}
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              aria-disabled={saving}
              onClick={() => {
                leave(() => void translate());
              }}
            >
              {t('translate.action')}
            </Button>
          </Alert>
        ) : null}
        {suggestions.missing > 0 ? (
          <Alert tone="info">
            <p>{t('suggestionsMissing', { count: suggestions.missing })}</p>
            {suggestions.failure ? <p>{tSuggestion(suggestions.failure)}</p> : null}
          </Alert>
        ) : null}
      </div>

      <DraftQuestions
        questions={draft.questions}
        base={draft.currency}
        saving={saving}
        onAnswer={(answers) => {
          void save({ kind: 'answers', ...answers }).then((result) => {
            if ('draft' in result) setSaid(t('said.answered'));
            else sayFailure(result.failure);
          });
        }}
      />

      {draft.pages.length > 1 ? (
        <nav aria-label={t('pages.label')}>
          <ol className="flex flex-wrap gap-2">
            {draft.pages.map(({ id, number }) => {
              const { waiting } = pageReview(draft, id, rules).counts;
              const here = id === page.id;
              return (
                <li key={id} data-page-status={current.pages.find((one) => one.id === id)?.status}>
                  <button
                    type="button"
                    aria-current={here ? 'page' : undefined}
                    onClick={() => {
                      goTo(id, false);
                    }}
                    className={cn(
                      'flex min-h-11 min-w-14 flex-col items-center justify-center rounded-button border px-2 py-1',
                      here
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-line bg-surface text-ink hover:bg-line/40',
                    )}
                  >
                    <span aria-hidden="true" className="text-small font-semibold">
                      {count(number)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-4 items-center text-caption leading-none',
                        !here && 'text-muted',
                      )}
                    >
                      {waiting > 0 ? (
                        t('pages.waitingShort', { count: count(waiting) })
                      ) : (
                        <Check className="size-4" />
                      )}
                    </span>
                    <span className="sr-only">
                      {waiting > 0
                        ? t('pages.waiting', { page: pageName(number), count: waiting })
                        : t('pages.done', { page: pageName(number) })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}

      <section aria-labelledby="draft-page" className="flex flex-col gap-4">
        <div className="flex max-w-3xl flex-col gap-3">
          <h3
            id="draft-page"
            ref={pageHeading}
            tabIndex={-1}
            className="text-title font-semibold outline-none"
          >
            {pageName(page.number)}
          </h3>
          {file.status === 'failed' && file.failure ? (
            <Alert tone="danger" title={t('againFailed')}>
              {tImports(`pageFailure.${file.failure}`)}
            </Alert>
          ) : null}
          {page.flags.map((flag) => (
            <Alert key={flag} tone="info">
              {tImports(`flags.page.${flag}`)}
            </Alert>
          ))}
          {page.priceNotes.length > 0 ? (
            <Lines label={t('priceNotes')} lines={page.priceNotes} />
          ) : null}
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
          <PagePhoto
            key={page.id}
            restaurantId={restaurant.id}
            importId={current.id}
            page={file}
            name={pageName(page.number)}
            className={cn(
              'z-10 lg:sticky lg:top-4 lg:w-1/2',
              // On a phone the photo stays in view above the dishes, except while one is typed in: the
              // keyboard needs the room then, and on a low screen there is none to spare.
              editing === null &&
                file.source === 'photo' &&
                '[@media(min-height:600px)]:max-lg:sticky max-lg:top-0 max-lg:bg-background max-lg:pb-2',
            )}
          />

          <div
            ref={list}
            className="flex min-w-0 flex-1 flex-col gap-5 max-lg:[&_:is(button,input,textarea,h5)]:scroll-mt-[42dvh]"
          >
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('show')}>
              <Chip
                selected={!onlyLook}
                onClick={() => {
                  setOnlyLook(false);
                }}
              >
                {t('filter.all', { count: count(counts.dishes) })}
              </Chip>
              <Chip
                selected={onlyLook}
                onClick={() => {
                  setOnlyLook(true);
                }}
              >
                {t('filter.look', { count: count(counts.look) })}
              </Chip>
            </div>
            {counts.clear > 0 && !handwritten ? (
              <div className="flex flex-col gap-1.5">
                <Button
                  className="self-start"
                  aria-disabled={saving}
                  onClick={() => {
                    if (!saving) leave(() => void acceptPage());
                  }}
                >
                  {t('acceptPage', { count: counts.clear })}
                </Button>
                <p className="text-caption text-muted">{t('acceptPageHint')}</p>
              </div>
            ) : null}

            {shown.length === 0 ? (
              <p className="text-small">{t(onlyLook ? 'filter.none' : 'noDishes')}</p>
            ) : null}
            {shown.map(({ category, dishes }) => (
              <div
                key={category.id}
                id={categoryAnchor(category.id)}
                className="flex flex-col gap-3"
              >
                {editing?.kind === 'category' && editing.id === category.id ? (
                  <DraftCategoryForm
                    category={category}
                    rules={rules}
                    enabledLocales={restaurant.enabledLocales}
                    saving={saving}
                    onSave={async (name): Promise<SaveOutcome> => {
                      const result = await save({
                        kind: 'category',
                        categoryId: category.id,
                        name,
                      });
                      if (!('draft' in result)) {
                        sayFailure(result.failure);
                        return { saved: false, failure: result.failure };
                      }
                      setSaid(t('said.category'));
                      close(categoryAnchor(category.id));
                      return { saved: true };
                    }}
                    onCancel={() => {
                      leave(() => {
                        close(categoryAnchor(category.id));
                      });
                    }}
                    onDirtyChange={setDirty}
                  />
                ) : (
                  <DraftCategoryHeading
                    category={category}
                    rules={rules}
                    onEdit={() => {
                      open({ kind: 'category', id: category.id });
                    }}
                  />
                )}
                <ul className="flex flex-col gap-3">
                  {dishes.map(({ dish }) => (
                    <li
                      key={dish.id}
                      id={dishAnchor(dish.id)}
                      data-dish={dish.name.en ?? dish.name.ar ?? ''}
                      data-dish-state={dishState(dish, rules)}
                    >
                      {editing?.kind === 'dish' && editing.opened.id === dish.id ? (
                        <EditDish
                          {...session}
                          dish={dish}
                          opened={editing.opened}
                          categoryId={editing.categoryId}
                        />
                      ) : (
                        <DraftDishCard
                          dish={dish}
                          state={dishState(dish, rules)}
                          rules={rules}
                          alsoOn={dish.alsoOn.flatMap((id) => {
                            const number = numbers.get(id);
                            return number === undefined ? [] : [pageName(number)];
                          })}
                          saving={saving}
                          onDecide={(decision) => void decide(dish, decision)}
                          onEdit={() => {
                            open({ kind: 'dish', opened: dish, categoryId: category.id });
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {page.missed.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-card border border-warning bg-card p-3">
                <h4 className="text-small font-semibold">{t('missing.seen')}</h4>
                <ul className="flex flex-col gap-2">
                  {page.missed.map((seen, index) => (
                    <li key={index} className="flex items-center justify-between gap-3 text-small">
                      <span>
                        <bdi>{seen.name}</bdi> <bdi className="text-muted">{seen.price}</bdi>
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="shrink-0"
                        aria-label={t('actionFor', { action: t('missing.add'), name: seen.name })}
                        onClick={() => {
                          open({ kind: 'missing', seen });
                        }}
                      >
                        {t('missing.add')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {page.unreadLines.length > 0 ? (
              <Lines label={t('unreadLines')} lines={page.unreadLines} />
            ) : null}
            {editing?.kind === 'missing' ? (
              <AddDish
                key={editing.seen?.name ?? ''}
                {...session}
                seen={editing.seen}
                page={{ id: page.id, name: pageName(page.number) }}
                categoryId={categories.at(-1)?.category.id ?? draft.categories[0]?.id ?? ''}
              />
            ) : null}

            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {nextPage ? (
                <Button
                  onClick={() => {
                    goTo(nextPage, true);
                  }}
                >
                  {t('nextPage', { page: pageName(numbers.get(nextPage) ?? 0) })}
                </Button>
              ) : summary.pending === 0 && summary.accepted > 0 && unnamed.length === 0 ? (
                // The last dish is far below the summary.
                <Button onClick={askToAdd}>{t('add.action', { count: summary.accepted })}</Button>
              ) : null}
              {editing?.kind === 'missing' ? null : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    open({ kind: 'missing', seen: null });
                  }}
                >
                  <Plus aria-hidden="true" />
                  {t('missing.action')}
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  leave(() => {
                    dirty.current = false;
                    setEditing(null);
                    setAsking(true);
                  });
                }}
              >
                <RotateCcw aria-hidden="true" className="rtl:-scale-x-100" />
                {t('again.action')}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <AddToMenuDialog
        open={adding}
        onOpenChange={setAdding}
        accepted={summary.accepted}
        pending={summary.pending}
        saving={saving}
        onConfirm={() => void addToMenu()}
      />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('again.title', { page: pageName(page.number) })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('again.description', { left: pagesLeft })}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('again.keep')}</AlertDialogCancel>
            <Button
              aria-disabled={busy}
              onClick={() => {
                if (busy) return;
                setAsking(false);
                onReadAgain(file);
              }}
            >
              {t('again.confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DiscardChangesDialog
        open={leaving !== null}
        onKeep={() => {
          setLeaving(null);
        }}
        onDiscard={() => {
          const action = leaving;
          setLeaving(null);
          dirty.current = false;
          action?.();
        }}
      />
    </>
  );
}

/** The dish being edited, in its card's place. */
function EditDish({
  dish,
  opened,
  categoryId,
  draft,
  rules,
  restaurant,
  saving,
  save,
  say,
  close,
  leave,
  setDirty,
}: Session & {
  /** As it is now. */
  dish: ImportDraftDish;
  /** As it was when the form opened: what was typed is compared with this. */
  opened: ImportDraftDish;
  categoryId: string;
}) {
  const t = useTranslations('imports.review');
  const locale = useLocale();
  const name = localizedName(opened.name, locale, rules.defaultLocale);
  // Somebody else, or an answer about the whole menu, changed it meanwhile: it is looked at again first.
  const moved = JSON.stringify(dish) !== JSON.stringify(opened);
  const accepted = dish.decision === 'accepted';

  const onSave = async (values: FormValues, accept: boolean): Promise<SaveOutcome> => {
    const checked = checkDraftDish(opened, categoryId, values, { accept, rules });
    if (!checked.ok) return { saved: false, errors: checked.errors };
    if (checked.set || accept) {
      const result = await save({
        kind: 'dish',
        dishId: dish.id,
        ...(checked.set ? { set: checked.set } : {}),
        // Its button stands under the reasons to look at the dish.
        ...(accept ? { decision: 'accepted' as const, checked: true } : {}),
      });
      if (!('draft' in result)) return { saved: false, failure: result.failure };
      const count = result.draft.summary.pending;
      say(accept ? t('said.accepted', { name, count }) : t('said.saved', { name }));
    }
    close(dishAnchor(dish.id));
    return { saved: true };
  };

  return (
    <DraftDishForm
      title={t('form.title', { name })}
      initial={draftDishToForm(opened, categoryId, rules.currency)}
      full
      categories={draft.categories}
      rules={rules}
      enabledLocales={restaurant.enabledLocales}
      saving={saving}
      acceptLabel={accepted || moved ? null : t('form.saveAccept')}
      saveLabel={t('form.save')}
      beforeButtons={
        <>
          <Printed texts={dish.printed.map(({ text }) => text)} />
          {accepted ? null : <DishFlags dish={dish} needs={dishNeeds(dish, rules)} rules={rules} />}
          {moved ? <Alert tone="info">{t('form.moved')}</Alert> : null}
        </>
      }
      onSave={onSave}
      onCancel={() => {
        leave(() => {
          close(dishAnchor(dish.id));
        });
      }}
      onDirtyChange={setDirty}
    />
  );
}

const dishIds = ({ categories }: ImportDraftView) =>
  categories.flatMap(({ dishes }) => dishes.map(({ id }) => id));

/** A dish the reading left out, typed from the photo. */
function AddDish({
  seen,
  page,
  categoryId,
  draft,
  rules,
  restaurant,
  saving,
  save,
  say,
  close,
  leave,
  setDirty,
}: Session & {
  /** What the second reader saw of it. */
  seen: { name: string; price: string } | null;
  page: { id: string; name: string };
  categoryId: string;
}) {
  const t = useTranslations('imports.review');
  const [initial] = useState(() => missingDishForm(categoryId, seen?.name));

  const onSave = async (values: FormValues): Promise<SaveOutcome> => {
    const checked = checkNewDish(values, rules);
    if (!checked.ok) return { saved: false, errors: checked.errors };
    const result = await save({ kind: 'add_dish', pageId: page.id, ...checked.dish });
    if (!('draft' in result)) return { saved: false, failure: result.failure };
    say(t('missing.saved'));
    const before = dishIds(draft);
    const added = dishIds(result.draft).find((id) => !before.includes(id));
    close(added ? dishAnchor(added) : null);
    return { saved: true };
  };

  return (
    <DraftDishForm
      title={t('missing.title', { page: page.name })}
      initial={initial}
      full={false}
      categories={draft.categories}
      rules={rules}
      enabledLocales={restaurant.enabledLocales}
      saving={saving}
      acceptLabel={null}
      saveLabel={t('missing.save')}
      beforeButtons={seen?.price ? <Printed texts={[seen.price]} /> : null}
      onSave={onSave}
      onCancel={() => {
        leave(() => {
          close(null);
        });
      }}
      onDirtyChange={setDirty}
    />
  );
}

/** Printed lines that belong to no dish. */
function Lines({ label, lines }: { label: string; lines: readonly string[] }) {
  return (
    <div className="flex flex-col gap-1 text-small">
      <p className="text-muted">{label}</p>
      <ul className="flex list-disc flex-col gap-0.5 ps-5">
        {lines.map((line, index) => (
          <li key={index}>
            <bdi>{line}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}
