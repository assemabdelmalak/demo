import { describe, expect, it } from 'vitest';

import {
  barState,
  canPublish,
  changesDraft,
  diffIsEmpty,
  draftIsEmpty,
  isPreviewLimit,
  type MenuDraftSummary,
  memberName,
  previewUrl,
  publishRefusal,
} from './publish';

const RID = '0190a000-0000-7000-8000-000000000001';
const stats = { items: 12, categories: 3, unconfirmedAllergenItems: 0, missingTranslations: 0 };
const noDiff = { layout: null, added: [], removed: [], priceChanges: [] };
const version = {
  id: '0190a000-0000-7000-8000-0000000000aa',
  version: 3,
  snapshotHash: 'a'.repeat(64),
  stats,
  publishedAt: '2026-12-10T12:00:00.000Z',
  publishedByUserId: '0190a000-0000-7000-8000-0000000000bb',
  current: true,
};

function summary(overrides: Partial<MenuDraftSummary> = {}): MenuDraftSummary {
  return {
    restaurantStatus: 'live',
    current: version,
    draft: { snapshotHash: 'b'.repeat(64), stats, diff: noDiff, requiredChoiceSoldOut: [] },
    unpublishedChanges: true,
    ...overrides,
  };
}

describe('barState and canPublish', () => {
  it('says nothing is published yet, and lets the first publish through', () => {
    const value = summary({ current: null, restaurantStatus: 'draft' });
    expect(barState(value)).toEqual({ kind: 'never' });
    expect(canPublish(value)).toBe(true);
  });

  it('names the live version and offers Publish when the draft differs', () => {
    expect(barState(summary())).toEqual({ kind: 'changes', version: 3 });
    expect(canPublish(summary())).toBe(true);
  });

  it('greys Publish out when the draft is what diners see (the owner’s decision)', () => {
    const value = summary({ unpublishedChanges: false });
    expect(barState(value)).toEqual({ kind: 'upToDate', version: 3 });
    expect(canPublish(value)).toBe(false);
  });
});

describe('draftIsEmpty and diffIsEmpty', () => {
  it('spots a draft with no dish diners would see', () => {
    expect(draftIsEmpty(summary())).toBe(false);
    expect(
      draftIsEmpty(
        summary({
          draft: {
            snapshotHash: 'c',
            stats: { ...stats, items: 0 },
            diff: noDiff,
            requiredChoiceSoldOut: [],
          },
        }),
      ),
    ).toBe(true);
  });

  it('treats a diff with any entry as not empty', () => {
    expect(diffIsEmpty(noDiff)).toBe(true);
    expect(diffIsEmpty({ ...noDiff, removed: [{ id: version.id, name: { en: 'Hummus' } }] })).toBe(
      false,
    );
    expect(diffIsEmpty({ ...noDiff, layout: { from: 'list', to: 'category' } })).toBe(false);
  });
});

describe('publishRefusal and isPreviewLimit', () => {
  it('gives an empty menu and nothing to publish their own messages', () => {
    expect(publishRefusal({ kind: 'code', code: 'MENU_EMPTY', status: 409 })).toBe('menuEmpty');
    expect(publishRefusal({ kind: 'code', code: 'NOTHING_TO_PUBLISH', status: 409 })).toBe(
      'nothingToPublish',
    );
  });

  it('leaves every other failure to the shared messages', () => {
    expect(publishRefusal({ kind: 'code', code: 'FORBIDDEN', status: 403 })).toBeNull();
    expect(publishRefusal({ kind: 'network' })).toBeNull();
    expect(publishRefusal({ kind: 'unknown', status: 409 })).toBeNull();
  });

  it('recognises the open-link limit only as a 409', () => {
    expect(isPreviewLimit({ kind: 'code', code: 'PREVIEW_LIMIT', status: 409 })).toBe(true);
    expect(isPreviewLimit({ kind: 'code', code: 'PREVIEW_LIMIT', status: 400 })).toBe(false);
    expect(isPreviewLimit({ kind: 'network' })).toBe(false);
  });
});

describe('previewUrl', () => {
  it('puts the token in the diner’s masked path, never in a query string', () => {
    expect(previewUrl('http://localhost:3000', 'abc_DEF-123')).toBe(
      'http://localhost:3000/preview/abc_DEF-123',
    );
    expect(previewUrl('https://m.raddmenu.com/', 'tok')).toBe('https://m.raddmenu.com/preview/tok');
  });
});

describe('changesDraft', () => {
  const api = 'http://localhost:4000';

  it('counts a successful write to the restaurant’s menu', () => {
    expect(changesDraft('PATCH', `${api}/v1/restaurants/${RID}/items/x`, RID)).toBe(true);
    expect(changesDraft('put', `${api}/v1/restaurants/${RID}/items/x/allergens`, RID)).toBe(true);
    expect(changesDraft('DELETE', `${api}/v1/restaurants/${RID}/categories/x`, RID)).toBe(true);
  });

  it('ignores reads, the publish itself, preview links and the exchange rate', () => {
    expect(changesDraft('GET', `${api}/v1/restaurants/${RID}/menu`, RID)).toBe(false);
    expect(changesDraft('POST', `${api}/v1/restaurants/${RID}/menu/publish`, RID)).toBe(false);
    expect(changesDraft('POST', `${api}/v1/restaurants/${RID}/menu/previews`, RID)).toBe(false);
    expect(changesDraft('DELETE', `${api}/v1/restaurants/${RID}/menu/previews/x`, RID)).toBe(false);
    expect(changesDraft('PUT', `${api}/v1/restaurants/${RID}/exchange-rate`, RID)).toBe(false);
  });

  it('ignores another restaurant and anything outside the restaurants', () => {
    expect(changesDraft('PATCH', `${api}/v1/restaurants/other/items/x`, RID)).toBe(false);
    expect(changesDraft('POST', `${api}/v1/assets/presign`, RID)).toBe(false);
    expect(changesDraft('POST', 'not a url', RID)).toBe(false);
  });
});

describe('memberName', () => {
  const members = [
    { userId: 'u1', name: 'Rania Haddad', displayName: 'Rania' },
    { userId: 'u2', name: 'Karim Nassar', displayName: null },
  ];

  it('prefers the display name, then the account name', () => {
    expect(memberName(members, 'u1')).toBe('Rania');
    expect(memberName(members, 'u2')).toBe('Karim Nassar');
  });

  it('returns null for someone who has left', () => {
    expect(memberName(members, 'u3')).toBeNull();
  });
});
