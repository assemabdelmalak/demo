'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { useApiClient } from '@radd/api-client/react';
import { restaurantSlugSchema } from '@radd/shared/dto';
import { cn } from '@radd/ui';

import { runApi } from '@/lib/auth-errors';
import { normalizeSlug } from '@/lib/slug';

export type SlugStatus = 'idle' | 'current' | 'checking' | 'available' | 'taken' | 'failed';

/** Long enough that typing a word sends one check, short enough to answer before Save. */
const DEBOUNCE_MS = 400;

/**
 * Whether a typed menu link (slug) is free (`GET /restaurants/slug-availability`, ADR-037), checked
 * a moment after typing stops. A malformed one is not sent: the form says what is wrong with it
 * on submit. The restaurant's own address is `current`, not taken. The API checks again on save,
 * so a failed check only says so and never blocks.
 */
export function useSlugAvailability(value: string, current: string | null = null): SlugStatus {
  const api = useApiClient();
  const slug = normalizeSlug(value);
  const valid = restaurantSlugSchema.safeParse(slug).success;
  const [settled, setSettled] = useState(slug);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(slug);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [slug]);

  const query = useQuery({
    queryKey: ['slug-availability', settled],
    queryFn: () =>
      runApi(() =>
        api.GET('/v1/restaurants/slug-availability', { params: { query: { slug: settled } } }),
      ),
    enabled: valid && settled === slug && slug !== current,
    staleTime: 10_000,
    retry: false,
  });

  if (!valid) return 'idle';
  if (slug === current) return 'current';
  const answer = query.data;
  if (settled !== slug || query.isFetching || !answer) return 'checking';
  if (!answer.ok) return 'failed';
  return answer.data.available ? 'available' : 'taken';
}

const ICONS = {
  checking: LoaderCircle,
  available: Check,
  taken: X,
  failed: TriangleAlert,
  current: Check,
} as const;

/**
 * The check's answer under the field, in a polite live region that stays mounted, so each new
 * answer is read out once and typing is never interrupted.
 */
export function SlugCheckStatus({ status, id }: { status: SlugStatus; id?: string }) {
  const t = useTranslations('slugCheck');
  const Icon = status === 'idle' ? null : ICONS[status];
  return (
    <p
      id={id}
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-h-5 items-center gap-1.5 text-caption',
        status === 'taken' ? 'font-semibold text-danger-text' : 'text-muted',
      )}
    >
      {Icon ? (
        <Icon
          aria-hidden="true"
          className={cn('size-4 shrink-0', status === 'checking' && 'animate-spin')}
        />
      ) : null}
      {status === 'idle' ? null : t(status)}
    </p>
  );
}
