/**
 * The only place a bill divides money (P5-T01.a, ADR-069; GROUP_ORDERING §7.2). Every amount is a
 * whole number of minor units, products are taken as `bigint` so nothing passes through a float,
 * and a split always adds up exactly to what was split.
 */

/** 100 % in basis points. */
export const FULL_BPS = 10_000;

/** A person as a tie between two parts is settled: who joined first, then the smaller ID. */
export interface JoinOrdered {
  id: string;
  /** An ISO 8601 instant. */
  joinedAt: string;
}

export function toSafeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount out of range');
  return result;
}

/** Refuses anything but a whole amount of 0 or more. */
export function assertAmount(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Not ${what}: ${String(value)}`);
  }
}

/** n / d to the nearest whole number, a half going up, for n ≥ 0 and d > 0. */
export function roundHalfUp(n: bigint, d: bigint): number {
  return toSafeNumber((2n * n + d) / (2n * d));
}

/**
 * A part of an amount given in basis points, to the nearest minor unit (a half goes up).
 *
 * @example percentOf(4_950, 1_000) === 495 // 10 % of $49.50
 */
export function percentOf(amount: number, bps: number): number {
  assertAmount(amount, 'an amount');
  assertAmount(bps, 'basis points');
  return roundHalfUp(BigInt(amount) * BigInt(bps), BigInt(FULL_BPS));
}

/**
 * The tax already inside an amount that includes it, for prices shown with VAT.
 *
 * @example includedTax(5_445, 1_100) === 540 // $54.45 holds $5.40 of VAT at 11 %
 */
export function includedTax(amount: number, bps: number): number {
  assertAmount(amount, 'an amount');
  assertAmount(bps, 'basis points');
  return amount - roundHalfUp(BigInt(amount) * BigInt(FULL_BPS), BigInt(FULL_BPS + bps));
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** People in the order they joined, ties by ID: the order cards show in and ties are settled in. */
export function byJoinOrder<T extends JoinOrdered>(people: readonly T[]): T[] {
  return people
    .map((person) => {
      const at = Date.parse(person.joinedAt);
      if (Number.isNaN(at)) throw new RangeError(`Not an instant: ${person.joinedAt}`);
      return { person, at };
    })
    .sort((a, b) => a.at - b.at || compareText(a.person.id, b.person.id))
    .map(({ person }) => person);
}

/**
 * Splits `amount` between `rows` by their weights with the largest remainder method: everyone gets
 * the whole part of their exact share, then the minor units left over go one each to the largest
 * remainders, the earlier row winning a tie. The parts add up exactly to `amount`, nobody is more
 * than one unit from their exact share, and a row with weight 0 gets nothing.
 *
 * Pass people in join order (`byJoinOrder`), so the same table always splits the same way.
 *
 * @example allocate(500, ['rami', 'nour', 'karim'], () => 1) // parts of 167, 167 and 166
 */
export function allocate<T>(
  amount: number,
  rows: readonly T[],
  weightOf: (row: T) => number,
): { row: T; part: number }[] {
  assertAmount(amount, 'an amount');
  const weighted = rows.map((row, index) => {
    const weight = weightOf(row);
    assertAmount(weight, 'a weight');
    return { row, index, weight: BigInt(weight) };
  });
  if (amount === 0) return rows.map((row) => ({ row, part: 0 }));

  const total = weighted.reduce((sum, { weight }) => sum + weight, 0n);
  if (total === 0n) throw new RangeError('Nobody to split the amount between');

  const parts = weighted.map(({ row, index, weight }) => {
    const exact = BigInt(amount) * weight;
    return { row, index, share: exact / total, remainder: exact % total };
  });
  let left = BigInt(amount) - parts.reduce((sum, { share }) => sum + share, 0n);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder) {
    if (left === 0n) break;
    part.share += 1n;
    left -= 1n;
  }
  return parts.map(({ row, share }) => ({ row, part: toSafeNumber(share) }));
}
