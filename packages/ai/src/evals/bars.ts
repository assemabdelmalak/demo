import { type SampleMenu } from './sample-menu.js';
import { type Counts } from './score.js';

/**
 * What reading must reach before it is used (ADR-081, AI_ARCHITECTURE §B9). A miss is reported to
 * the owner with its figures; the bars are not lowered to pass.
 */
export const BARS = {
  /** Percent of printed dishes found, over all menus. */
  found: 95,
  /** Percent of found dishes with every price right. */
  pricesRight: { clean: 98, difficult: 90 },
  /** Percent of dishes with a wrong price that nothing points at. */
  silent: { clean: 0, difficult: 1 },
} as const;

/** Over this percent of right dishes flagged, people stop looking at flags: the rules need work. */
export const FLAGGED_FOR_NOTHING_WATCH = 20;

export interface Bar {
  name: string;
  /** "At least 95%". */
  asks: string;
  part: number;
  whole: number;
  met: boolean;
}

export type Difficulty = SampleMenu['difficulty'];

/** Whole numbers only, so that 94.96% does not become 95%. Nothing measured is nothing met. */
const atLeast = (part: number, whole: number, percent: number) =>
  whole > 0 && part * 100 >= percent * whole;
const atMost = (part: number, whole: number, percent: number) =>
  whole > 0 && part * 100 <= percent * whole;

/** A group with no menu in it (a run with `--only`) is left out. */
export function measure(totals: Readonly<Record<Difficulty, Counts>>): Bar[] {
  const all = (['clean', 'difficult'] as const).filter((group) => totals[group].dishes > 0);
  const sum = (key: keyof Counts) => all.reduce((total, group) => total + totals[group][key], 0);
  return [
    {
      name: 'Dishes found',
      asks: `at least ${BARS.found}%`,
      part: sum('found'),
      whole: sum('dishes'),
      met: atLeast(sum('found'), sum('dishes'), BARS.found),
    },
    ...all.map((group) => ({
      name: `Prices right, ${group} menus`,
      asks: `at least ${BARS.pricesRight[group]}%`,
      part: totals[group].pricesRight,
      whole: totals[group].found,
      met: atLeast(totals[group].pricesRight, totals[group].found, BARS.pricesRight[group]),
    })),
    ...all.map((group) => ({
      name: `Wrong prices without a flag, ${group} menus`,
      asks: BARS.silent[group] === 0 ? 'none' : `at most ${BARS.silent[group]}%`,
      part: totals[group].silent,
      whole: totals[group].dishes,
      met: atMost(totals[group].silent, totals[group].dishes, BARS.silent[group]),
    })),
  ];
}
