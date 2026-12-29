import { type Failure, type Result } from '@/lib/auth-errors';

const POLL_MS = 1_500;
/** A minute without an answer about a run: the owner is told, and the run goes on without us. */
const MAX_MISSED = 40;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const mayPass = ({ kind }: Failure) => kind === 'network' || kind === 'rate-limited';

/**
 * Follows a piece of work that a restaurant gave to AI until it ends (ADR-079, ADR-080). The run is the
 * server's: leaving the page stops only the following. `data` is null when the run failed, and the
 * whole answer is null when the page was left (`here`).
 */
export async function followRun<T>(
  load: () => Promise<Result<{ status: string; result: T | null }>>,
  here: () => boolean,
): Promise<Result<T | null> | null> {
  for (let missed = 0; here();) {
    await wait(POLL_MS);
    const run = await load();
    if (!run.ok) {
      missed += 1;
      if (!mayPass(run.failure) || missed > MAX_MISSED) return run;
      continue;
    }
    missed = 0;
    if (run.data.result) return { ok: true, data: run.data.result };
    if (run.data.status === 'failed') return { ok: true, data: null };
  }
  return null;
}
