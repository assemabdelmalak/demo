import { toNestErrors, validateFieldsNatively } from '@hookform/resolvers';
import { type FieldError, type FieldValues, type Resolver } from 'react-hook-form';
import { type z } from 'zod';

/**
 * A form error for a zod issue. The issue code (`too_small`, `invalid_format`, …) becomes the
 * error's `type`, which the console translates (`useFieldMessage`); the schema's English message
 * is kept only for debugging and never shown.
 */
export function issueErrors(
  issues: readonly { path: readonly PropertyKey[]; code: string; message: string }[],
  mapPath: (path: string) => string = (path) => path,
): Record<string, FieldError> {
  const errors: Record<string, FieldError> = {};
  for (const issue of issues) {
    const path = mapPath(issue.path.map(String).join('.') || 'root');
    // The first issue on a field is the one to fix first (zod checks rules in order).
    errors[path] ??= { type: issue.code, message: issue.message };
  }
  return errors;
}

export interface InputResolverOptions<O> {
  /** Moves an issue to the field that shows it, e.g. `name.en` to a single `name` input. */
  mapPath?: (path: string) => string;
  /** Rules that span fields, checked once the fields themselves pass (`restaurantSettingsIssues`). */
  crossCheck?: (
    output: O,
  ) => readonly { path: readonly PropertyKey[]; code?: string; message: string }[];
}

/**
 * A react-hook-form resolver that validates what the form will send, not what it holds: the form
 * keeps text as typed (empty strings, a percentage) and `toInput` turns it into the API's input,
 * which the shared schema then checks exactly as the API will (ADR-037). The submit handler gets
 * the schema's output.
 */
export function inputResolver<F extends FieldValues, O>(
  schema: z.ZodType<O>,
  toInput: (values: F) => unknown,
  { mapPath, crossCheck }: InputResolverOptions<O> = {},
): Resolver<F, unknown, O> {
  return (values, _context, options) => {
    const parsed = schema.safeParse(toInput(values));
    const issues = parsed.success
      ? (crossCheck?.(parsed.data) ?? []).map((issue) => ({
          ...issue,
          code: issue.code ?? 'custom',
        }))
      : parsed.error.issues;
    if (parsed.success && issues.length === 0) {
      if (options.shouldUseNativeValidation) validateFieldsNatively({}, options);
      return { values: parsed.data, errors: {} };
    }
    return { values: {}, errors: toNestErrors(issueErrors(issues, mapPath), options) };
  };
}

/**
 * The dotted paths of a form's errors, in the order the form holds them (`name.en`,
 * `variants.1.price`, `variants` for a list's own). A form split into tabs opens the first.
 */
export function errorPaths(errors: unknown, prefix = ''): string[] {
  if (!errors || typeof errors !== 'object') return [];
  const node = errors as Record<string, unknown>;
  const own = typeof node.type === 'string' ? [prefix] : [];
  const nested = Object.entries(node).flatMap(([key, child]) => {
    if (key === 'ref' || key === 'type' || key === 'message' || key === 'types') return [];
    // A list's own error sits under `root`; it is shown at the list.
    const path = key === 'root' ? prefix : prefix ? `${prefix}.${key}` : key;
    return errorPaths(child, path);
  });
  return [...own, ...nested].filter(
    (path, index, all) => path !== '' && all.indexOf(path) === index,
  );
}
