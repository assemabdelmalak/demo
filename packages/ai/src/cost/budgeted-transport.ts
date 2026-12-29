import {
  AiDisabledError,
  type AiFeature,
  type AiOffReason,
  type JsonSchema,
  LlmError,
  type LlmReply,
  type LlmRequest,
  type LlmTransport,
  type LlmUsage,
} from '../client/llm-client.js';
import { costMicros, highestCostMicros } from './prices.js';

export interface SpendRequest {
  organizationId: string;
  feature: AiFeature;
  model: string;
  /** The most the attempt can cost, in millionths of a dollar. */
  maxCostMicros: bigint;
  /** The attempt is over after this long, one way or the other. */
  timeoutMs: number;
}

export type Reservation =
  | { ok: true; holdId: string }
  | {
      ok: false;
      reason: Extract<
        AiOffReason,
        'organization_off' | 'limit_reached' | 'organization_limit_reached'
      >;
    };

/** Where the month's spending is kept. The worker's is in PostgreSQL. */
export interface SpendLedger {
  /** Sets the money aside in one atomic step, or says why not. Throws when it cannot tell. */
  reserve(request: SpendRequest): Promise<Reservation>;
  /** Replaces what was set aside by the real cost, or by all of it when `null`: cost unknown. */
  settle(organizationId: string, holdId: string, costMicros: bigint | null): Promise<void>;
  /** The books could not be read or written. The caller has its answer already. */
  onError(error: unknown, step: 'reserve' | 'settle'): void;
}

/**
 * The money guard (ADR-075): an attempt is sent only after its highest possible cost was set
 * aside within the month's budget and the organisation's part of it, so calls running side by side
 * cannot pass either together.
 */
export class BudgetedTransport implements LlmTransport {
  constructor(
    private readonly transport: LlmTransport,
    private readonly ledger: SpendLedger,
  ) {}

  async send(request: LlmRequest, schema: JsonSchema): Promise<LlmReply> {
    const holdId = await this.reserve(request, schema);
    // Billed for all we know, until the reply or the error says how much.
    let usage: LlmUsage | null = null;
    try {
      const reply = await this.transport.send(request, schema);
      usage = reply.usage;
      return reply;
    } catch (error) {
      if (error instanceof LlmError) usage = error.usage;
      throw error;
    } finally {
      await this.settle(request, holdId, usage);
    }
  }

  private async reserve(request: LlmRequest, schema: JsonSchema): Promise<string> {
    const { organizationId, feature, model, timeoutMs } = request;
    const maxCostMicros = highestCostMicros(request, schema);
    if (maxCostMicros === null) throw new AiDisabledError('no_price');
    let reservation: Reservation;
    try {
      reservation = await this.ledger.reserve({
        organizationId,
        feature,
        model,
        maxCostMicros,
        timeoutMs,
      });
    } catch (error) {
      this.ledger.onError(error, 'reserve');
      throw new AiDisabledError('spend_unknown');
    }
    if (!reservation.ok) throw new AiDisabledError(reservation.reason);
    return reservation.holdId;
  }

  /**
   * An answer that was paid for is not thrown away because the books could not be written: the
   * money stays set aside, and the ledger counts all of it as spent once the hold runs out.
   */
  private async settle(request: LlmRequest, holdId: string, usage: LlmUsage | null): Promise<void> {
    try {
      const cost = usage && costMicros(request.model, usage);
      await this.ledger.settle(request.organizationId, holdId, cost);
    } catch (error) {
      this.ledger.onError(error, 'settle');
    }
  }
}
