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
  useSyncExternalStore,
} from 'react';

import {
  buildSearchIndex,
  filterMenu,
  hasFilters,
  highlightParts,
  FILTER_PARAMS,
  type FilterSpice,
  type MenuFilters,
  NO_FILTERS,
  parseMenuFilters,
  type SearchMatch,
  searchMenu,
  tokenize,
} from '@radd/shared/search';
import { cn, inputClasses, SearchIcon } from '@radd/ui';

import { DishRowView } from '@/components/dish-row-view';
import { useFilterEvent, useSearchEvent } from '@/components/menu-analytics';
import { searchResultLinkId } from '@/lib/dish-link';
import { type MenuFilterOptions } from '@/lib/menu-filters';
import { SHOWN_DESCRIPTION, SHOWN_NAME, type SearchDish } from '@/lib/menu-search';

/**
 * Search results take the place of the menu (UX §6.2, ADR-054, P3-T05.a), narrowed by the filter
 * chips under the bar (P3-T05.b). With filters on and no words typed, the results are the whole
 * menu, filtered, in menu order.
 */

interface MenuSearchState {
  query: string;
  setQuery: (query: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** True while there is a query or a filter to answer: the results show and the menu hides. */
  active: boolean;
  /** The query the results answer (a moment behind the field while typing). */
  answered: string;
  /** Whether the answered query has words (else the results are the menu, filtered). */
  searching: boolean;
  filters: MenuFilters;
  setFilters: (filters: MenuFilters) => void;
  filterOptions: MenuFilterOptions;
  /**
   * Passing every filter, best first. `everyChoiceAdds`: every option of a required choice adds
   * an excluded allergen; `extrasAdd`: an option the diner can leave out adds one.
   */
  matches: (SearchMatch & { extrasAdd: boolean; everyChoiceAdds: boolean })[];
  /** Passing the other filters, but not confirmed free of the excluded allergens (AS §4). */
  notConfirmed: SearchMatch[];
  /** How many the allergen rule hid. */
  hidden: number;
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
/** The search form's ID: the filter fields belong to it, so they travel with `?q=`. */
export const SEARCH_FORM_ID = 'menu-search-form';

/**
 * Holds the query and the filters for the bar and the results. Both are client state, so they
 * survive the page's refresh on a live change (ADR-053); `initialQuery` is `?q=` and
 * `initialFilters` the filter parameters, which the form sends when the phone has no
 * JavaScript, so search and filters work there too (rendered on the server).
 */
export function MenuSearchProvider({
  dishes,
  initialQuery,
  initialFilters = NO_FILTERS,
  filterOptions,
  path,
  children,
}: {
  dishes: SearchDish[];
  initialQuery: string;
  initialFilters?: MenuFilters;
  filterOptions: MenuFilterOptions;
  path: string;
  children: ReactNode;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState(initialFilters);
  const [open, setOpen] = useState(initialQuery.trim() !== '' || hasFilters(initialFilters));
  const answered = useDeferredValue(query);
  const index = useMemo(
    () => buildSearchIndex(dishes.map(({ id, fields }) => ({ id, fields }))),
    [dishes],
  );
  const byId = useMemo(() => new Map(dishes.map((dish) => [dish.id, dish])), [dishes]);
  const searching = tokenize(answered).length > 0;
  const found = useMemo<SearchMatch[]>(
    () =>
      searching
        ? searchMenu(index, answered)
        : dishes.map(({ id }) => ({ id, score: 0, ranges: {} })),
    [searching, index, answered, dishes],
  );
  const filtered = useMemo(
    () =>
      filterMenu(
        found.filter((match) => byId.has(match.id)),
        (match) => (byId.get(match.id) as SearchDish).filter,
        filters,
      ),
    [found, byId, filters],
  );
  const active = open && (searching || hasFilters(filters));
  // Analytics (P3-T07.b): what the diner looked for and how many dishes it found.
  useSearchEvent(searching ? answered : '', filtered.matches.length);
  useFilterEvent(filters);

  // A saved copy (P3-T06) was saved without a search: one opened offline from an address with
  // `?q=` or filters (sent by the form with no JavaScript) applies them once, after hydration.
  const savedSearch = useSyncExternalStore(noSubscription, savedCopySearch, () => null);
  const [appliedSaved, setAppliedSaved] = useState(false);
  if (savedSearch !== null && !appliedSaved) {
    setAppliedSaved(true);
    const params = new URLSearchParams(savedSearch);
    const fromAddress = parseMenuFilters(
      Object.fromEntries(Object.values(FILTER_PARAMS).map((key) => [key, params.getAll(key)])),
    );
    const top = filterOptions.price?.max ?? null;
    const saved = {
      ...fromAddress,
      maxPrice:
        top === null || fromAddress.maxPrice === null || fromAddress.maxPrice >= top
          ? null
          : fromAddress.maxPrice,
    };
    const words = (params.get('q') ?? '').slice(0, 100);
    if (words.trim() !== '' || hasFilters(saved)) {
      setQuery(words);
      setFilters(saved);
      setOpen(true);
    }
  }

  const state = useMemo<MenuSearchState>(
    () => ({
      query,
      setQuery,
      open,
      setOpen,
      active,
      answered,
      searching,
      filters,
      setFilters,
      filterOptions,
      matches: filtered.matches.map(({ dish, extrasAdd, everyChoiceAdds }) => ({
        ...dish,
        extrasAdd,
        everyChoiceAdds,
      })),
      notConfirmed: filtered.notConfirmed,
      hidden: filtered.hidden,
      dishes: byId,
      path,
      close: () => {
        setQuery('');
        setFilters(NO_FILTERS);
        setOpen(false);
      },
    }),
    [query, open, active, answered, searching, filters, filterOptions, filtered, byId, path],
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
        id={SEARCH_FORM_ID}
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
 * The filter chips, then the menu's categories, or the results in their place while there is a
 * query or a filter. The categories stay in the page, hidden, so closing the search puts the
 * diner back where they were.
 */
export function MenuSearchArea({ children }: { children: ReactNode }) {
  const { active } = useMenuSearch();
  return (
    <>
      <MenuFilterChips />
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

function ResultRow({
  dish,
  match,
  eager,
  extrasAdd,
  everyChoiceAdds,
}: {
  dish: SearchDish;
  match: SearchMatch;
  eager: boolean;
  extrasAdd: boolean;
  everyChoiceAdds: boolean;
}) {
  const t = useTranslations('menu.filters');
  const tDish = useTranslations('menu.dish');
  const field = (key: string) => dish.fields.find((candidate) => candidate.key === key);
  const name = field(SHOWN_NAME)?.text ?? '';
  const description = field(SHOWN_DESCRIPTION)?.text ?? null;
  // Found by its name in another language only: show that name under the row's.
  const otherName =
    Object.keys(match.ranges).length === 0 || match.ranges[SHOWN_NAME]
      ? null
      : dish.fields.find((candidate) => candidate.kind === 'name' && match.ranges[candidate.key]);
  return (
    <DishRowView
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
      eager={eager}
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
      {everyChoiceAdds ? (
        // The owner's choice (ADR-054): such a dish is listed, so this line must stand out.
        <p className="text-small font-semibold" data-testid="filter-every-choice-note">
          {t('everyChoiceAdds')}
        </p>
      ) : null}
      {extrasAdd ? (
        <p className="text-small text-muted" data-testid="filter-extras-note">
          {t('extrasAdd')}
        </p>
      ) : null}
    </DishRowView>
  );
}

function MenuSearchResults() {
  const t = useTranslations('menu.search');
  const tFilters = useTranslations('menu.filters');
  const tAllergens = useTranslations('allergens');
  const {
    matches,
    notConfirmed,
    hidden,
    dishes,
    answered,
    searching,
    filters,
    setFilters,
    setQuery,
    setOpen,
    path,
    close,
  } = useMenuSearch();
  const shown = matches.flatMap((match) => {
    const dish = dishes.get(match.id);
    return dish ? [{ dish, match }] : [];
  });
  const unsure = notConfirmed.flatMap((match) => {
    const dish = dishes.get(match.id);
    return dish ? [{ dish, match }] : [];
  });
  const filtering = hasFilters(filters);
  const excluding = filters.avoid.length > 0;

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
      {shown.length === 0 && unsure.length === 0 ? (
        <div className="flex flex-col items-start gap-2" data-testid="search-empty">
          <p className="text-body">
            {searching ? t('nothing', { query: answered.trim() }) : tFilters('nothing')}
          </p>
          <div className="flex flex-wrap gap-2">
            {searching ? (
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
            ) : null}
            {filtering ? (
              <button
                type="button"
                onClick={() => {
                  setFilters(NO_FILTERS);
                }}
                className="inline-flex min-h-11 items-center rounded-button border border-muted px-4 text-small font-semibold"
              >
                {tFilters('clear')}
              </button>
            ) : null}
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
      ) : null}
      {shown.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {shown.map(({ dish, match }, position) => (
            <ResultRow
              key={dish.id}
              dish={dish}
              match={match}
              extrasAdd={match.extrasAdd}
              everyChoiceAdds={match.everyChoiceAdds}
              eager={position < EAGER_PHOTOS}
            />
          ))}
        </ul>
      ) : null}
      {excluding && unsure.length > 0 ? (
        // ALLERGEN_SAFETY §4: dishes with any status not confirmed sit apart, folded.
        <details className="rounded-allergen border border-line" data-testid="filter-not-confirmed">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-small font-semibold">
            {tFilters('notConfirmed', { count: unsure.length, n: String(unsure.length) })}
          </summary>
          <ul className="flex flex-col divide-y divide-line border-t border-line px-3">
            {unsure.map(({ dish, match }) => (
              <ResultRow
                key={dish.id}
                dish={dish}
                match={match}
                extrasAdd={false}
                everyChoiceAdds={false}
                eager={false}
              />
            ))}
          </ul>
        </details>
      ) : null}
      {excluding && hidden > 0 ? (
        <p className="text-small text-muted" data-testid="filter-hidden">
          {tFilters('hidden', { count: hidden, n: String(hidden) })}
        </p>
      ) : null}
      {excluding ? (
        // P3-T06: a filter by allergen on a saved menu answers from what the phone saved.
        <p className="text-small font-semibold" data-saved-note data-testid="filter-saved-note">
          {tAllergens('savedNote')}
        </p>
      ) : null}
    </section>
  );
}

/** True once React runs in the browser; false on the server and with no JavaScript. */
const noSubscription = () => () => {};

/** The address's query when the page is a saved copy (`<html data-saved-at>`, P3-T06), else null. */
function savedCopySearch(): string | null {
  return document.documentElement.dataset.savedAt === undefined ? null : window.location.search;
}
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

const chipClasses =
  'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-chip border px-3 text-small transition-colors select-none';
const chipOff = 'border-line bg-surface text-ink hover:bg-line/40';
const chipOn = 'border-primary bg-primary text-on-primary';
/** A chip that is a checkbox: the input stays in the page for the keyboard and the form. */
const checkChipClasses = cn(
  chipClasses,
  chipOff,
  'has-checked:border-primary has-checked:bg-primary has-checked:text-on-primary',
  'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary',
);
const panelClasses = 'mt-2 flex flex-col gap-3 rounded-allergen border border-line p-3';

const SPICE_CHOICES: (FilterSpice | null)[] = [null, 0, 1, 2];

/**
 * The filter chips under the open search bar (UX §6.2, P3-T05.b): a chip per diet some dish
 * fits, then "Exclude allergens" (the 14 allergens), the highest price and the spice level, each
 * opening its panel in place. Every field belongs to the search form, so with no JavaScript the
 * "Show dishes" button sends them with `?q=`; with JavaScript the results follow each change.
 * Shown by CSS whenever the search is open (globals.css), so it needs no JavaScript to appear.
 */
function MenuFilterChips() {
  const t = useTranslations('menu.filters');
  const { filters, setFilters, filterOptions } = useMenuSearch();
  const hydrated = useHydrated();
  const { price } = filterOptions;
  const set = (change: Partial<MenuFilters>) => {
    setFilters({ ...filters, ...change });
  };
  const toggle = <T extends string>(
    list: readonly T[],
    value: T,
    on: boolean,
    order: readonly T[],
  ) => order.filter((item) => (item === value ? on : list.includes(item)));
  const priceValue = filters.maxPrice ?? price?.max ?? 0;
  const priceLabel =
    filters.maxPrice === null || !price
      ? t('anyPrice')
      : t('upTo', { price: price.labels[filters.maxPrice] ?? price.labels[price.max] ?? '' });
  const spiceLabel = (level: FilterSpice | null) =>
    level === null ? t('spiceAny') : t('spiceUpTo', { level: String(level) });

  return (
    <section aria-label={t('title')} className="flex-col gap-2" data-filters>
      <div className="flex flex-wrap items-start gap-2">
        {filterOptions.diets.map((diet) => (
          <label key={diet} className={checkChipClasses} data-testid={`filter-diet-${diet}`}>
            <input
              type="checkbox"
              form={SEARCH_FORM_ID}
              name={FILTER_PARAMS.diet}
              value={diet}
              checked={filters.diets.includes(diet)}
              onChange={(event) => {
                set({
                  diets: toggle(filters.diets, diet, event.target.checked, filterOptions.diets),
                });
              }}
              className="sr-only"
            />
            {t(`diet.${diet}`)}
          </label>
        ))}

        <details className="group open:basis-full" data-testid="filter-allergens">
          <summary
            className={cn(chipClasses, filters.avoid.length > 0 ? chipOn : chipOff, 'list-none')}
            data-filter-chip
          >
            {t('avoid', { count: filters.avoid.length, n: String(filters.avoid.length) })}
          </summary>
          <fieldset className={panelClasses}>
            <legend className="sr-only">{t('avoidLegend')}</legend>
            <p className="text-small text-muted">{t('avoidHint')}</p>
            <div className="grid grid-cols-2 gap-x-3">
              {filterOptions.allergens.map(({ code, name }) => (
                <label
                  key={code}
                  className="flex min-h-11 cursor-pointer items-center gap-2 text-small"
                >
                  <input
                    type="checkbox"
                    form={SEARCH_FORM_ID}
                    name={FILTER_PARAMS.avoid}
                    value={code}
                    checked={filters.avoid.includes(code)}
                    onChange={(event) => {
                      set({
                        avoid: toggle(
                          filters.avoid,
                          code,
                          event.target.checked,
                          filterOptions.allergens.map((allergen) => allergen.code),
                        ),
                      });
                    }}
                    className="size-5 accent-primary"
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
        </details>

        {price ? (
          <details className="group open:basis-full" data-testid="filter-price">
            <summary
              className={cn(chipClasses, filters.maxPrice !== null ? chipOn : chipOff, 'list-none')}
              data-filter-chip
            >
              {filters.maxPrice === null ? t('price') : priceLabel}
            </summary>
            <div className={panelClasses}>
              <label htmlFor="filter-price" className="text-small font-semibold">
                {priceLabel}
              </label>
              <input
                id="filter-price"
                type="range"
                form={SEARCH_FORM_ID}
                name={FILTER_PARAMS.max}
                min={price.min}
                max={price.max}
                step={price.step}
                value={priceValue}
                aria-valuetext={priceLabel}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  set({ maxPrice: value >= price.max ? null : value });
                }}
                className="w-full accent-primary"
              />
              <div className="flex justify-between text-small text-muted" aria-hidden>
                <span>{price.labels[price.min]}</span>
                <span>{price.labels[price.max]}</span>
              </div>
            </div>
          </details>
        ) : null}

        <details className="group open:basis-full" data-testid="filter-spice">
          <summary
            className={cn(chipClasses, filters.maxSpice !== null ? chipOn : chipOff, 'list-none')}
            data-filter-chip
          >
            {filters.maxSpice === null ? t('spice') : spiceLabel(filters.maxSpice)}
          </summary>
          <fieldset className={panelClasses}>
            <legend className="sr-only">{t('spice')}</legend>
            {SPICE_CHOICES.map((level) => (
              <label
                key={String(level)}
                className="flex min-h-11 cursor-pointer items-center gap-2 text-small"
              >
                <input
                  type="radio"
                  form={SEARCH_FORM_ID}
                  name={FILTER_PARAMS.spice}
                  value={level === null ? '' : String(level)}
                  checked={filters.maxSpice === level}
                  onChange={() => {
                    set({ maxSpice: level });
                  }}
                  className="size-5 accent-primary"
                />
                {spiceLabel(level)}
              </label>
            ))}
          </fieldset>
        </details>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {hydrated ? null : (
          // With no JavaScript the fields only count once the form is sent.
          <button
            type="submit"
            form={SEARCH_FORM_ID}
            className="inline-flex min-h-11 items-center rounded-button border border-primary bg-primary px-4 text-small font-semibold text-on-primary"
            data-testid="filter-submit"
          >
            {t('show')}
          </button>
        )}
        {hydrated && hasFilters(filters) ? (
          <button
            type="button"
            onClick={() => {
              setFilters(NO_FILTERS);
            }}
            className="inline-flex min-h-11 items-center px-2 text-small font-semibold underline underline-offset-4"
            data-testid="filter-clear"
          >
            {t('clear')}
          </button>
        ) : null}
      </div>
    </section>
  );
}
