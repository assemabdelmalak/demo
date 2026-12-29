import { UnrecoverableError, type Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { isFinalFailure, ReportingWorkerHost } from './reporting-worker-host';

const job = (attemptsMade: number, attempts?: number) =>
  ({ attemptsMade, opts: attempts === undefined ? {} : { attempts } }) as Job;

describe('isFinalFailure', () => {
  it('waits for the last attempt before calling a failure final', () => {
    expect(isFinalFailure(job(1, 3), new Error('transient'))).toBe(false);
    expect(isFinalFailure(job(2, 3), new Error('transient'))).toBe(false);
    expect(isFinalFailure(job(3, 3), new Error('transient'))).toBe(true);
  });

  it('treats a job without retries as final on its first failure', () => {
    expect(isFinalFailure(job(1), new Error('x'))).toBe(true);
  });

  it('is final at once for UnrecoverableError, including copies matched by name', () => {
    expect(isFinalFailure(job(1, 3), new UnrecoverableError('bad payload'))).toBe(true);
    const copy = Object.assign(new Error('bad payload'), { name: 'UnrecoverableError' });
    expect(isFinalFailure(job(1, 3), copy)).toBe(true);
  });

  it('is final when BullMQ has no job to report', () => {
    expect(isFinalFailure(undefined, new Error('x'))).toBe(true);
  });
});

describe('what the queue keeps of a failed job (security review of Phase 6)', () => {
  class Failing extends ReportingWorkerHost {
    constructor(private readonly error: Error) {
      super();
    }

    process(): Promise<never> {
      return Promise.reject(this.error);
    }
  }
  const failed = (error: Error) =>
    new Failing(error).process().catch((caught: unknown) => caught) as Promise<Error>;

  it('is the statement that failed, never the values it was sent', async () => {
    const error = new Error(
      'Failed query: update "import_jobs" set "draft" = $1\nparams: {"name":"Hummus Beiruti"}',
    );
    const caught = await failed(error);
    // BullMQ keeps the message and the stack.
    expect(`${caught.message}${String(caught.stack)}`).not.toContain('Beiruti');
    expect(caught.message).toContain('update "import_jobs"');
    expect(caught.stack).toMatch(/\n {4}at /);
    expect(caught).toBe(error);
  });

  it('is any other error as it was', async () => {
    const error = new UnrecoverableError('invalid payload');
    expect(await failed(error)).toBe(error);
    expect(error.message).toBe('invalid payload');
  });
});
