import { type MenuLayout } from '../dto/restaurants.js';
import { type LocalizedText } from '../localized-text.js';
import { type MenuSnapshotContent, snapshotItemsInOrder, snapshotMenuLayout } from './snapshot.js';

/**
 * What a publish changes for diners, shown in the publish dialog (P2-T08.b): dishes added and
 * removed, every price that changed, in menu order, and a new menu layout (ADR-050).
 */
export interface SnapshotDiff {
  /** The owner chose another layout; null when it stays, and before the first version. */
  layout: { from: MenuLayout; to: MenuLayout } | null;
  added: { id: string; name: LocalizedText }[];
  removed: { id: string; name: LocalizedText }[];
  priceChanges: {
    id: string;
    name: LocalizedText;
    /** The size whose price changed; null for the dish's single price. */
    variantId: string | null;
    variantName: LocalizedText | null;
    from: number;
    to: number;
  }[];
}

/** The difference from `previous` (null before the first version) to `next`. */
export function diffSnapshots(
  previous: MenuSnapshotContent | null,
  next: MenuSnapshotContent,
): SnapshotDiff {
  const before = previous ? snapshotItemsInOrder(previous) : [];
  const after = snapshotItemsInOrder(next);
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const afterIds = new Set(after.map((item) => item.id));

  const layoutBefore = previous ? snapshotMenuLayout(previous) : null;
  const layoutAfter = snapshotMenuLayout(next);
  const diff: SnapshotDiff = {
    layout:
      layoutBefore !== null && layoutBefore !== layoutAfter
        ? { from: layoutBefore, to: layoutAfter }
        : null,
    added: [],
    removed: [],
    priceChanges: [],
  };
  for (const item of after) {
    const old = beforeById.get(item.id);
    if (!old) {
      diff.added.push({ id: item.id, name: item.name });
      continue;
    }
    if (old.variants.length === 0 && item.variants.length === 0 && old.price !== item.price) {
      diff.priceChanges.push({
        id: item.id,
        name: item.name,
        variantId: null,
        variantName: null,
        from: old.price,
        to: item.price,
      });
    }
    const oldVariants = new Map(old.variants.map((variant) => [variant.id, variant]));
    for (const variant of item.variants) {
      const was = oldVariants.get(variant.id);
      if (was && was.price !== variant.price) {
        diff.priceChanges.push({
          id: item.id,
          name: item.name,
          variantId: variant.id,
          variantName: variant.name,
          from: was.price,
          to: variant.price,
        });
      }
    }
  }
  for (const item of before) {
    if (!afterIds.has(item.id)) diff.removed.push({ id: item.id, name: item.name });
  }
  return diff;
}
