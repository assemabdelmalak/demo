import { describe, expect, it } from 'vitest';

import {
  joinTableBodySchema,
  PARTICIPANT_COLORS,
  participantEmojiSchema,
  participantInitial,
  participantNameSchema,
  pickParticipantColor,
  updateMyParticipantBodySchema,
} from './sessions.js';

describe('pickParticipantColor', () => {
  it('gives the first colour nobody at the table has', () => {
    expect(pickParticipantColor([])).toBe(PARTICIPANT_COLORS[0]);
    expect(pickParticipantColor([PARTICIPANT_COLORS[0], PARTICIPANT_COLORS[2]])).toBe(
      PARTICIPANT_COLORS[1],
    );
    // Case does not matter.
    expect(pickParticipantColor([PARTICIPANT_COLORS[0].toLowerCase()])).toBe(PARTICIPANT_COLORS[1]);
  });

  it('with all twelve taken, gives the one the fewest people have', () => {
    const all = [...PARTICIPANT_COLORS];
    expect(pickParticipantColor(all)).toBe(PARTICIPANT_COLORS[0]);
    expect(pickParticipantColor([...all, PARTICIPANT_COLORS[0]])).toBe(PARTICIPANT_COLORS[1]);
  });
});

describe('participant names', () => {
  it('trims, collapses spaces and keeps any script and emoji', () => {
    expect(participantNameSchema.parse('  Rami   K ')).toBe('Rami K');
    expect(participantNameSchema.parse('مايا')).toBe('مايا');
    expect(participantNameSchema.parse('Lea 🌯')).toBe('Lea 🌯');
    expect(participantNameSchema.parse('x'.repeat(24))).toHaveLength(24);
  });

  it('refuses empty, too long, control and direction-override characters', () => {
    for (const bad of ['', '   ', 'x'.repeat(25), 'a\u0000b', '\u202Eevil', 'a\u2066b']) {
      expect(participantNameSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('shows an initial: the first character, upper-cased', () => {
    expect(participantInitial('rami')).toBe('R');
    expect(participantInitial('مايا')).toBe('م');
    expect(participantInitial('👩‍🍳 Chef')).toBe('👩‍🍳');
    expect(participantInitial('   ')).toBe('?');
  });
});

describe('participant emoji', () => {
  it('takes one emoji and nothing else', () => {
    for (const ok of ['🌯', '👩‍🍳', '❤️', '👍🏽']) {
      expect(participantEmojiSchema.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['', 'a', '🌯🌯', ':)', '1']) {
      expect(participantEmojiSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('join and update bodies', () => {
  it('needs a name and a UI language to join, and nothing more', () => {
    expect(joinTableBodySchema.parse({ displayName: 'Rami', locale: 'ar' })).toEqual({
      displayName: 'Rami',
      locale: 'ar',
    });
    expect(joinTableBodySchema.safeParse({ displayName: 'Rami', locale: 'fr' }).success).toBe(
      false,
    );
    expect(
      joinTableBodySchema.safeParse({ displayName: 'Rami', locale: 'en', role: 'host' }).success,
    ).toBe(false);
  });

  it('changes at least one field, and takes null to drop the emoji', () => {
    expect(updateMyParticipantBodySchema.safeParse({}).success).toBe(false);
    expect(updateMyParticipantBodySchema.parse({ emoji: null })).toEqual({ emoji: null });
    expect(updateMyParticipantBodySchema.parse({ isReady: true })).toEqual({ isReady: true });
  });
});
