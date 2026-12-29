import {
  type Reservation,
  type SpendLedger,
  type SpendRequest,
} from '../cost/budgeted-transport.js';

/**
 * The hard stop of a paid run (`EVAL_BUDGET_USD`): the same money guard as the worker's, with its
 * books in memory. Every attempt sets its highest possible cost aside first, so a run can end
 * under the budget and never over it.
 */
export class RunBudget implements SpendLedger {
  private readonly holds = new Map<string, bigint>();
  private waiting: (() => void)[] = [];
  private spent = 0n;
  private last = 0;

  constructor(private readonly budgetMicros: bigint) {}

  /** An attempt whose cost nobody knows counts in full. */
  get spentMicros(): bigint {
    return this.spent;
  }

  /**
   * What others set aside is mostly given back, so a call that fits without them waits for them
   * instead of ending the run early.
   */
  async reserve({ maxCostMicros }: SpendRequest): Promise<Reservation> {
    for (;;) {
      const held = [...this.holds.values()].reduce((sum, one) => sum + one, 0n);
      if (this.spent + held + maxCostMicros <= this.budgetMicros) break;
      if (held === 0n || this.spent + maxCostMicros > this.budgetMicros) {
        return { ok: false, reason: 'limit_reached' };
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.last += 1;
    const holdId = String(this.last);
    this.holds.set(holdId, maxCostMicros);
    return { ok: true, holdId };
  }

  settle(_organizationId: string, holdId: string, costMicros: bigint | null): Promise<void> {
    this.spent += costMicros ?? this.holds.get(holdId) ?? 0n;
    this.holds.delete(holdId);
    for (const goOn of this.waiting.splice(0)) goOn();
    return Promise.resolve();
  }

  /** Nothing here can fail: there is no database. */
  onError(error: unknown): void {
    throw error;
  }
}
