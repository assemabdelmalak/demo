import { type FastifyInstance } from 'fastify';

import { DomainError } from '@radd/shared';

import { toProblem } from './problem';
import { sendProblem } from './problem.filter';

/** Deeper than any body or query we take; beyond it the walk stops and validation decides. */
const MAX_DEPTH = 64;

/**
 * Whether a parsed body or query holds U+0000 anywhere, in a key or a value. PostgreSQL's `text`
 * cannot store it, so such a string fails at the database and answered `500` (security review of
 * Phase 4, L1). Buffers and other non-JSON values are left to their routes.
 */
export function holdsNullCharacter(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  if (depth >= MAX_DEPTH || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((entry) => holdsNullCharacter(entry, depth + 1));
  // Raw bytes and streams (uploads) are not text. Parsed queries come with their own prototype,
  // so anything else is walked as a record.
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
  if (typeof (value as { pipe?: unknown }).pipe === 'function') return false;
  return Object.entries(value).some(
    ([key, entry]) => key.includes('\u0000') || holdsNullCharacter(entry, depth + 1),
  );
}

/**
 * Refuses a request whose body or query holds a null character with `400 VALIDATION_FAILED`,
 * before any route runs. After the hooks that parse bodies (the analytics beacon's text body),
 * so every parsed body is checked.
 */
export function registerNullCharacterRefusal(fastify: FastifyInstance, typeBase: string): void {
  fastify.addHook('preValidation', async (request, reply) => {
    if (!holdsNullCharacter(request.body) && !holdsNullCharacter(request.query)) return;
    const refusal = new DomainError('VALIDATION_FAILED', {
      detail: 'Text must not contain the null character (U+0000).',
    });
    sendProblem(reply, request, toProblem(refusal, typeBase), typeBase);
    return reply;
  });
}
