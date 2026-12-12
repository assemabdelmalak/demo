import { describe, expect, it, vi } from 'vitest';

import { catchCommandErrors } from './catch-command-errors';

describe('catchCommandErrors (ADR-053)', () => {
  it('logs a failed command that nobody waits for, instead of an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const client = {
        publish: () => Promise.reject(new Error('Connection is closed.')),
      };
      const onError = vi.fn();
      catchCommandErrors(client, onError);

      void client.publish();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(onError).toHaveBeenCalledWith('publish', expect.any(Error));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('gives the caller the same result and keeps `this`', async () => {
    const client = {
      prefix: 'x:',
      subscribe(this: { prefix: string }, channel: string) {
        return Promise.resolve(`${this.prefix}${channel}`);
      },
      quit: () => 'untouched',
    };
    const quit = client.quit;
    catchCommandErrors(client, vi.fn());

    await expect(client.subscribe('a')).resolves.toBe('x:a');
    expect(client.quit).toBe(quit);
  });

  it('still rejects for a caller that waits', async () => {
    const client = { unsubscribe: () => Promise.reject(new Error('down')) };
    const onError = vi.fn();
    catchCommandErrors(client, onError);

    await expect(client.unsubscribe()).rejects.toThrow('down');
    expect(onError).toHaveBeenCalledOnce();
  });
});
