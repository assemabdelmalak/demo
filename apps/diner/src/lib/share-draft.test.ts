import { describe, expect, it } from 'vitest';

import { type SessionItemView, uuidv7 } from '@radd/shared';

import {
  initialChoice,
  isChosen,
  partText,
  previewParts,
  setCustom,
  setWeight,
  sharedWithMe,
  shareProblem,
  sharesToSend,
  toggle,
} from './share-draft';

const RAMI = uuidv7();
const NOUR = uuidv7();
const LINA = uuidv7();

const line = (
  participantId: string,
  shares: { participantId: string; weight: number }[] = [],
  status: SessionItemView['status'] = 'draft',
) => ({ participantId, shares, status, id: uuidv7() }) as unknown as SessionItemView;

describe('the share sheet’s choices', () => {
  it('starts with the owner alone for a line nobody shares', () => {
    const choice = initialChoice(line(RAMI));
    expect(choice).toEqual({ ownerId: RAMI, chosen: { [RAMI]: 1 }, custom: false });
    expect(sharesToSend(choice)).toEqual([]);
    expect(previewParts(choice)).toEqual({ [RAMI]: '1' });
  });

  it('starts from the split as it is, custom when the portions differ', () => {
    const equal = initialChoice(
      line(RAMI, [
        { participantId: RAMI, weight: 1 },
        { participantId: NOUR, weight: 1 },
      ]),
    );
    expect(equal.custom).toBe(false);
    const custom = initialChoice(
      line(RAMI, [
        { participantId: RAMI, weight: 2 },
        { participantId: NOUR, weight: 1 },
      ]),
    );
    expect(custom.custom).toBe(true);
    expect(previewParts(custom)).toEqual({ [RAMI]: '⅔', [NOUR]: '⅓' });
  });

  it('leaves out someone who left the table, so the split can still be saved', () => {
    const shared = line(RAMI, [
      { participantId: RAMI, weight: 2 },
      { participantId: NOUR, weight: 1 },
      { participantId: LINA, weight: 1 },
    ]);
    const choice = initialChoice(shared, new Set([RAMI, NOUR]));
    expect(Object.keys(choice.chosen)).toEqual([RAMI, NOUR]);
    expect(choice.custom).toBe(true);
    expect(initialChoice(shared, new Set([RAMI])).chosen).toEqual({ [RAMI]: 1 });
  });

  it('shares hummus by three in equal parts', () => {
    let choice = initialChoice(line(RAMI));
    choice = toggle(toggle(choice, NOUR), LINA);
    expect(previewParts(choice)).toEqual({ [RAMI]: '⅓', [NOUR]: '⅓', [LINA]: '⅓' });
    expect(sharesToSend(choice)).toEqual([
      { participantId: RAMI, weight: 1 },
      { participantId: NOUR, weight: 1 },
      { participantId: LINA, weight: 1 },
    ]);
  });

  it('never takes the owner out', () => {
    const choice = initialChoice(line(RAMI));
    expect(toggle(choice, RAMI)).toBe(choice);
    expect(isChosen(toggle(choice, RAMI), RAMI)).toBe(true);
  });

  it('unticking someone takes them out', () => {
    const choice = toggle(toggle(initialChoice(line(RAMI)), NOUR), NOUR);
    expect(isChosen(choice, NOUR)).toBe(false);
    expect(sharesToSend(choice)).toEqual([]);
  });

  it('keeps custom portions between 1 and 20, and sends them only when custom', () => {
    let choice = toggle(initialChoice(line(RAMI)), NOUR);
    choice = setWeight(choice, NOUR, 25);
    expect(choice.chosen[NOUR]).toBe(20);
    choice = setWeight(choice, NOUR, 0);
    expect(choice.chosen[NOUR]).toBe(1);
    choice = setWeight(choice, RAMI, 2);
    expect(sharesToSend(choice).every((share) => share.weight === 1)).toBe(true);
    choice = setCustom(choice, true);
    expect(sharesToSend(choice)).toEqual([
      { participantId: RAMI, weight: 2 },
      { participantId: NOUR, weight: 1 },
    ]);
    // Someone not chosen has no portions to set.
    expect(setWeight(choice, LINA, 3)).toBe(choice);
  });
});

describe('parts and lines shared with me', () => {
  it('reads my part of a line', () => {
    const shared = line(RAMI, [
      { participantId: RAMI, weight: 1 },
      { participantId: NOUR, weight: 1 },
      { participantId: LINA, weight: 1 },
    ]);
    expect(partText(shared, NOUR)).toBe('⅓');
    expect(partText(line(RAMI), RAMI)).toBe('1');
    expect(partText(line(RAMI), NOUR)).toBeNull();
  });

  it('lists other people’s drafts that I share, and nothing else', () => {
    const mine = line(NOUR, [
      { participantId: NOUR, weight: 1 },
      { participantId: RAMI, weight: 1 },
    ]);
    const theirsShared = line(RAMI, [
      { participantId: RAMI, weight: 1 },
      { participantId: NOUR, weight: 1 },
    ]);
    const theirsSent = line(
      RAMI,
      [
        { participantId: RAMI, weight: 1 },
        { participantId: NOUR, weight: 1 },
      ],
      'accepted',
    );
    const theirsAlone = line(LINA);
    expect(
      sharedWithMe({
        me: { participantId: NOUR },
        items: [mine, theirsShared, theirsSent, theirsAlone],
      }),
    ).toEqual([theirsShared]);
    expect(sharedWithMe(null)).toEqual([]);
  });
});

describe('shareProblem', () => {
  it.each([
    [409, 'SHARE_TARGET_INVALID', 'SHARE_TARGET_INVALID'],
    [409, 'ITEM_NOT_DRAFT', 'ITEM_NOT_DRAFT'],
    [409, 'SESSION_NOT_OPEN', 'SESSION_NOT_OPEN'],
    [403, 'NOT_ITEM_OWNER', 'ITEM_NOT_DRAFT'],
    [404, 'NOT_FOUND', 'ITEM_NOT_DRAFT'],
    [403, 'PARTICIPANT_NOT_ACTIVE', 'NOT_AT_TABLE'],
    [410, 'SESSION_CLOSED', 'NOT_AT_TABLE'],
    [429, 'RATE_LIMITED', 'RATE_LIMITED'],
    [422, 'SHARE_OWNER_REQUIRED', 'FAILED'],
    [500, null, 'FAILED'],
  ] as const)('%i %s reads %s', (status, code, problem) => {
    expect(shareProblem(status, code)).toBe(problem);
  });
});
