import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import { type FastifyRequest } from 'fastify';

export const IDEMPOTENT = 'radd:idempotent';
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

/**
 * Marks a mutation that must carry an `Idempotency-Key` (UUID) header (API §1, CLAUDE §3.6).
 * Repeating the key with the same request returns the first response; with a different request,
 * 422 IDEMPOTENCY_MISMATCH. See ADR-015.
 */
export const Idempotent = (options: IdempotentOptions = {}): MethodDecorator =>
  SetMetadata(IDEMPOTENT, options);

export interface IdempotentOptions {
  /**
   * For an answer that is large and can be read again: it is not kept. The handler is called for a
   * repeated request too, with `@Replayed()` true, and must then only read (security review of Phase 6).
   */
  readAgain?: boolean;
}

/** True when this request was carried out before: only on an `@Idempotent({ readAgain: true })` route. */
export const Replayed = createParamDecorator(
  (_data: unknown, context: ExecutionContext): boolean =>
    context.switchToHttp().getRequest<FastifyRequest>().idempotentReplay === true,
);

declare module 'fastify' {
  interface FastifyRequest {
    idempotentReplay?: boolean;
  }
}
