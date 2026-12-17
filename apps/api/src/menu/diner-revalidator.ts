import { type LoggerService } from '@nestjs/common';

import { type MenuRevalidateBody } from '@radd/shared';

/** How long a publish waits for the diner before giving up on revalidating it (ADR-041). */
export const REVALIDATE_TIMEOUT_MS = 2_000;

/**
 * Tells the diner app to drop what it cached for some tags (`menuCache.tag`). Called after a
 * publish commits; a failure is logged and never fails the publish, because the diner's caches
 * expire on their own within seconds (the pointer is cached for 15 s).
 */
export abstract class DinerRevalidator {
  abstract revalidate(tags: readonly string[]): Promise<void>;
}

/** `POST {DINER_PUBLIC_URL}/api/revalidate` with the shared secret, as ARCHITECTURE §6.5 says. */
export class HttpDinerRevalidator extends DinerRevalidator {
  constructor(
    private readonly dinerUrl: string,
    private readonly secret: string,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async revalidate(tags: readonly string[]): Promise<void> {
    try {
      const response = await fetch(new URL('/api/revalidate', this.dinerUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-revalidate-secret': this.secret },
        body: JSON.stringify({ tags: [...tags] } satisfies MenuRevalidateBody),
        // The secret goes to the diner app's own address only, never on to wherever a redirect
        // points (security review of Phase 2).
        redirect: 'error',
        signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(
          { status: response.status, tags },
          'diner revalidation refused; its caches expire on their own',
        );
      }
    } catch (error) {
      this.logger.warn(
        {
          err: error instanceof Error ? { name: error.name, message: error.message } : error,
          tags,
        },
        'diner revalidation failed; its caches expire on their own',
      );
    }
  }
}
