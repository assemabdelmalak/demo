'use client';

import { useTranslations } from 'next-intl';
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  use,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  buildSearchIndex,
  highlightParts,
  type SearchMatch,
  searchMenu,
  tokenize,
} from '@radd/shared/search';
import { inputClasses, SearchIcon } from '@radd/ui';

import { DishRowView } from '@/components/dish-row-view';
import { searchResultLinkId } from '@/lib/dish-link';
import { SHOWN_DESCRIPTION, SHOWN_NAME, type SearchDish } from '@/lib/menu-search';

/** Search results take the place of the menu (UX §6.2, ADR-054, P3-T05.a). */

interface MenuSearchState {
  query: string;
  setQuery: (query: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** True while there is a query to answer: the results show and the menu hides. */
  active: boolean;
  /** The query the results answer (a moment behind the field while typing). */
  answered: string;
  matches: SearchMatch[];
  dishes: ReadonlyMap<string, SearchDish>;
  /** The page's own path: where the field's form goes when the phone has no JavaScript. */
  path: string;
  close: () => void;
}

const MenuSearchContext = createContext<MenuSearchState | null>(null);

function useMenuSearch(): MenuSearchState {
  const state = use(MenuSearchContext);
  if (!state) throw new Error('A menu search part was rendered outside MenuSearchProvider.');
  return state;
}

/** The search field's ID, for its label and to focus it. */
const FIELD_ID = 'menu-search';

/**
 * Holds the query for the bar and the results. The query is client state, so it survives the
 * page's refresh on a live change (ADR-053); `initialQuery` is `?q=`, which the field's form
 * sends when the phone has no JavaScript, so search works there too (rendered on the server).
 */
export function MenuSearchProvider({
  dishes,
  initialQuery,
  path,
  children,
}: {
  dishes: SearchDish[];
  initialQuery: string;
  path: string;
  children: ReactNode;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(initialQuery.trim() !== '');
  const answered = useDeferredValue(query);
  const index = useMemo(
    () => buildSearchIndex(dishes.map(({ id, fields }) => ({ id, fields }))),
    [dishes],
  );
  const byId = useMemo(() => new Map(dishes.map((dish) => [dish.id, dish])), [dishes]);
  const matches = useMemo(() => searchMenu(index, answered), [index, answered]);
  const active = open && tokenize(answered).length > 0;

  const state = useMemo<MenuSearchState>(
    () => ({
      query,
      setQuery,
      open,
      setOpen,
      active,
      answered,
      matches,
      dishes: byId,
      path,
      close: () => {
        setQuery('');
        setOpen(false);
      },
    }),
    [query, open, active, answered, matches, byId, path],
  );
  return <MenuSearchContext value={state}>{children}</MenuSearchContext>;
}

/**
 * The search button in the tab row, which opens into a full-width field (UX §6.2). A native
 * `<details>`, so it opens without JavaScript too; the bar's CSS hides the tabs while it is open.
 */
export function MenuSearchControl() {
  const t = useTranslations('menu.search');
  const { query, setQuery, open, setOpen, path, close } = useMenuSearch();
  const fieldRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const opened = useRef(open);

  // Opening moves the focus into the field; closing gives it back to the button.
  useEffect(() => {
    if (opened.current === open) return;
    opened.current = open;
    if (open) fieldRef.current?.focus();
    else summaryRef.current?.focus();
  }, [open]);

  const onClose = (event: MouseEvent) => {
    event.preventDefault();
    close();
  };

  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="shrink-0 open:flex-1"
      data-testid="menu-search"
    >
      <summary
        ref={summaryRef}
        className="flex size-11 cursor-pointer list-none items-center justify-center text-ink"
        data-search-button
      >
        <SearchIcon />
        <span className="sr-only">{t('open')}</span>
      </summary>
      <form
        role="search"
        action={path}
        method="get"
        className="flex items-center gap-1 py-1 ps-3 pe-1"
        onSubmit={(event) => {
          // The results follow the typing; Enter only puts the keyboard away.
          event.preventDefault();
          fieldRef.current?.blur();
        }}
      >
        <label htmlFor={FIELD_ID} className="sr-only">
          {t('label')}
        </label>
        <input
          ref={fieldRef}
          id={FIELD_ID}
          name="q"
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
          }}
          placeholder={t('placeholder')}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className={inputClasses}
        />
        <a
          href={path}
          onClick={onClose}
          className="inline-flex min-h-11 shrink-0 items-center px-2 text-small font-semibold underline-offset-4 hover:underline"
        >
          {t('close')}
        </a>
      </form>
    </details>
  );
}

/**
 * The menu's categories, or the results in their place while there is a query. The categories
 * stay in the page, hidden, so closing the search puts the diner back where they were.
 */
export function MenuSearchArea({ children }: { children: ReactNode }) {
  const { active } = useMenuSearch();
  return (
    <>
      {active ? <MenuSearchResults /> : null}
      <div hidden={active} className="flex flex-col gap-6">
        {children}
      </div>
    </>
  );
}

function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] | undefined }) {
  return highlightParts(text, ranges).map((part, index) =>
    part.match ? (
      <mark key={index} className="rounded-sm bg-primary/15 text-ink" data-testid="search-match">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

/** Photos of the first results load at once, as on the menu. */
const EAGER_PHOTOS = 6;

function MenuSearchResults() {
  const t = useTranslations('menu.search');
  const tDish = useTranslations('menu.dish');
  const { matches, dishes, answered, setQuery, setOpen, path, close } = useMenuSearch();
  const shown = matches.flatMap((match) => {
    const dish = dishes.get(match.id);
    return dish ? [{ dish, match }] : [];
  });

  return (
    <section
      aria-labelledby="search-results-title"
      className="flex flex-col gap-4"
      data-testid="search-results"
    >
      <h2 id="search-results-title" className="sr-only">
        {t('title')}
      </h2>
      <p role="status" className="text-small text-muted" data-testid="search-count">
        {/* Western digits in both languages (UX §2). */}
        {t('count', { count: shown.length, n: String(shown.length) })}
      </p>
      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-2" data-testid="search-empty">
          <p className="text-body">{t('nothing', { query: answered.trim() })}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setOpen(true);
                document.getElementById(FIELD_ID)?.focus();
              }}
              className="inline-flex min-h-11 items-center rounded-button border border-muted px-4 text-small font-semibold"
            >
              {t('clear')}
            </button>
            <a
              href={path}
              onClick={(event) => {
                event.preventDefault();
                close();
              }}
              className="inline-flex min-h-11 items-center px-2 text-small font-semibold underline underline-offset-4"
            >
              {t('back')}
            </a>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {shown.map(({ dish, match }, position) => {
            const field = (key: string) => dish.fields.find((candidate) => candidate.key === key);
            const name = field(SHOWN_NAME)?.text ?? '';
            const description = field(SHOWN_DESCRIPTION)?.text ?? null;
            // Found by its name in another language only: show that name under the row's.
            const otherName = match.ranges[SHOWN_NAME]
              ? null
              : dish.fields.find(
                  (candidate) => candidate.kind === 'name' && match.ranges[candidate.key],
                );
            return (
              <DishRowView
                key={dish.id}
                dish={dish}
                name={<Highlighted text={name} ranges={match.ranges[SHOWN_NAME]} />}
                description={
                  description ? (
                    <Highlighted text={description} ranges={match.ranges[SHOWN_DESCRIPTION]} />
                  ) : null
                }
                labels={{
                  vegan: dish.tags.vegan ? tDish('vegan') : null,
                  spice: dish.tags.spice > 0 ? tDish('spice', { level: dish.tags.spice }) : null,
                  chefPick: dish.tags.chefPick ? tDish('chefPick') : null,
                  unavailable:
                    dish.state === 'available'
                      ? null
                      : tDish(dish.state === 'soldOut' ? 'soldOut' : 'notNow'),
                }}
                image={dish.image}
                state={dish.state}
                href={dish.href}
                linkId={searchResultLinkId(dish.id)}
                eager={position < EAGER_PHOTOS}
                testId="search-result"
              >
                {otherName ? (
                  <p
                    className="text-small text-muted"
                    lang={otherName.key.split(':')[1]}
                    dir="auto"
                    data-testid="search-other-name"
                  >
                    <Highlighted text={otherName.text} ranges={match.ranges[otherName.key]} />
                  </p>
                ) : null}
              </DishRowView>
            );
          })}
        </ul>
      )}
    </section>
  );
}
