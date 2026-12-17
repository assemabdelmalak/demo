/**
 * The Redis adapter sends some commands without waiting for them: it subscribes when a
 * namespace is created, publishes to other instances and unsubscribes on close. If Valkey is
 * unreachable or the connection is closing (as at shutdown, or in a test that stops the app at
 * once), those commands fail with nothing to receive the error, and Node reports an unhandled
 * rejection. This gives each such command a handler, so the failure is logged instead
 * (ADR-053). The promise the caller gets is unchanged.
 */
export const ADAPTER_COMMANDS = [
  'publish',
  'spublish',
  'subscribe',
  'psubscribe',
  'ssubscribe',
  'unsubscribe',
  'punsubscribe',
  'sunsubscribe',
] as const;

type Commands = Record<string, ((...args: unknown[]) => unknown) | undefined>;

export function catchCommandErrors(
  client: object,
  onError: (command: string, error: unknown) => void,
  commands: readonly string[] = ADAPTER_COMMANDS,
): void {
  const target = client as Commands;
  for (const command of commands) {
    const original = target[command];
    if (typeof original !== 'function') continue;
    target[command] = (...args: unknown[]) => {
      const result = original.apply(client, args);
      if (result instanceof Promise) {
        result.catch((error: unknown) => {
          onError(command, error);
        });
      }
      return result;
    };
  }
}
