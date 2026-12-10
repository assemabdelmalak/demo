import {
  Bean,
  CircleMinus,
  CircleQuestionMark,
  createLucideIcon,
  Egg,
  Fish,
  type LucideIcon,
  type LucideProps,
  Milk,
  Nut,
  OctagonAlert,
  Shell,
  Shrimp,
  TriangleAlert,
  Wheat,
  Wine,
} from 'lucide-react';

import { type AllergenCode, type AllergenStatus } from '@radd/shared';

import { cn } from '../lib/cn.js';

/*
 * The allergens no icon set draws, drawn here on the same 24 px grid with 2 px strokes, so they
 * read at 20 px beside the others (ALLERGEN_SAFETY §1). Every icon is decoration: its name is
 * always written next to it.
 */

/** A peanut in its shell: two lobes and a waist, with the shell's dimples. */
const Peanut = createLucideIcon('peanut', [
  [
    'path',
    {
      d: 'M12 2.5c-2.8 0-4.5 2.1-4.5 4.7 0 1.8 1.1 3 1.1 4.4 0 1.3-1.6 2.4-1.6 5 0 3 2.3 4.9 5 4.9s5-1.9 5-4.9c0-2.6-1.6-3.7-1.6-5 0-1.4 1.1-2.6 1.1-4.4 0-2.6-1.7-4.7-4.5-4.7Z',
      key: 'shell',
    },
  ],
  ['path', { d: 'M10.5 6.5h.01', key: 'dimple-1' }],
  ['path', { d: 'M13.5 8.5h.01', key: 'dimple-2' }],
  ['path', { d: 'M10.5 15.5h.01', key: 'dimple-3' }],
  ['path', { d: 'M13.5 18h.01', key: 'dimple-4' }],
]);

/** Three seeds, each a drop. */
const seed = (x: number, y: number) =>
  `M${String(x)} ${String(y)}c-1.6 2-2.5 3.6-2.5 5a2.5 2.5 0 0 0 5 0c0-1.4-.9-3-2.5-5Z`;
const Sesame = createLucideIcon('sesame', [
  ['path', { d: seed(12, 2.5), key: 'seed-top' }],
  ['path', { d: seed(7, 12), key: 'seed-start' }],
  ['path', { d: seed(17, 12), key: 'seed-end' }],
]);

/** A head of celery: three stalks from one base, leaves on top. */
const Celery = createLucideIcon('celery', [
  ['path', { d: 'M12 21.5V10', key: 'stalk-middle' }],
  ['path', { d: 'M8 21.5c0-4 .9-8 2.6-11', key: 'stalk-start' }],
  ['path', { d: 'M16 21.5c0-4-.9-8-2.6-11', key: 'stalk-end' }],
  ['path', { d: 'M7 21.5h10', key: 'base' }],
  ['path', { d: 'M12 10c-1.4-2.6-3.9-3.4-6-2.8.6 2.2 2.8 3.6 6 2.8Z', key: 'leaf-start' }],
  ['path', { d: 'M12 10c1.4-2.6 3.9-3.4 6-2.8-.6 2.2-2.8 3.6-6 2.8Z', key: 'leaf-end' }],
  ['path', { d: 'M12 10c-1-2.4-.6-5 1-7 1 1.9.8 4.6-1 7Z', key: 'leaf-top' }],
]);

/** A squeeze bottle with a nozzle and a label band. */
const Mustard = createLucideIcon('mustard', [
  ['rect', { x: '7', y: '9', width: '10', height: '12.5', rx: '2', key: 'bottle' }],
  ['path', { d: 'M9 9l1-3h4l1 3', key: 'shoulder' }],
  ['path', { d: 'M12 6V2.5', key: 'nozzle' }],
  ['path', { d: 'M7 14.5h10', key: 'label' }],
]);

/** A lupin flower: a spike of florets on a stem, with a leaf either side. */
const Lupin = createLucideIcon('lupin', [
  ['path', { d: 'M12 22v-9', key: 'stem' }],
  ['circle', { cx: '12', cy: '3', r: '1.25', key: 'floret-1' }],
  ['circle', { cx: '8.75', cy: '7.25', r: '1.25', key: 'floret-2' }],
  ['circle', { cx: '15.25', cy: '7.25', r: '1.25', key: 'floret-3' }],
  ['circle', { cx: '12', cy: '10.5', r: '1.25', key: 'floret-4' }],
  ['path', { d: 'M12 18c-2-1.5-4.5-1.5-6.5 0 2 1.5 4.5 1.5 6.5 0Z', key: 'leaf-start' }],
  ['path', { d: 'M12 18c2-1.5 4.5-1.5 6.5 0-2 1.5-4.5 1.5-6.5 0Z', key: 'leaf-end' }],
]);

/** One icon per allergen of ALLERGEN_SAFETY §1. Sulphites show a glass of wine, their best-known source. */
export const ALLERGEN_ICONS: Readonly<Record<AllergenCode, LucideIcon>> = {
  gluten: Wheat,
  crustaceans: Shrimp,
  eggs: Egg,
  fish: Fish,
  peanuts: Peanut,
  soybeans: Bean,
  milk: Milk,
  tree_nuts: Nut,
  celery: Celery,
  mustard: Mustard,
  sesame: Sesame,
  sulphites: Wine,
  lupin: Lupin,
  molluscs: Shell,
};

/**
 * One shape per status, so a status never rests on colour alone (UX_SPEC §3): an octagon for
 * "contains", a triangle for "may contain", a circle with a bar for "not present", a circle with
 * a question mark for "not known" (and, on the diner's side, "not confirmed").
 */
export const ALLERGEN_STATUS_ICONS: Readonly<Record<AllergenStatus, LucideIcon>> = {
  contains: OctagonAlert,
  may_contain: TriangleAlert,
  free: CircleMinus,
  unknown: CircleQuestionMark,
};

/** The text colour of each status (system colours, never the restaurant's theme). */
export const ALLERGEN_STATUS_TONE: Readonly<Record<AllergenStatus, string>> = {
  contains: 'text-allergen-contains',
  may_contain: 'text-allergen-may-contain',
  free: 'text-allergen-free',
  unknown: 'text-allergen-unknown',
};

export function AllergenIcon({ allergen, ...props }: LucideProps & { allergen: AllergenCode }) {
  const Icon = ALLERGEN_ICONS[allergen];
  return <Icon data-allergen={allergen} {...props} />;
}

/** A status's icon in its colour; pass `tone={false}` to keep the surrounding text colour. */
export function AllergenStatusIcon({
  status,
  tone = true,
  className,
  ...props
}: LucideProps & { status: AllergenStatus; tone?: boolean }) {
  const Icon = ALLERGEN_STATUS_ICONS[status];
  return (
    <Icon
      data-status={status}
      className={cn(tone && ALLERGEN_STATUS_TONE[status], className)}
      {...props}
    />
  );
}
