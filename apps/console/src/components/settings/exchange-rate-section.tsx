'use client';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { useApiClient } from '@radd/api-client/react';
import {
  Alert,
  Button,
  Field,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@radd/ui';

import { SectionFooter, SettingsSection } from './settings-section';
import { useSignedOutRedirect } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { type Failure, runApi } from '@/lib/auth-errors';
import { formatDateTime, formatNumber } from '@/lib/numbers';
import {
  type ExchangeRateForm,
  exchangeRateResolver,
  type RestaurantDetail,
  serverFieldErrors,
} from '@/lib/restaurant-settings';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

const PAGE_SIZE = 10;

/**
 * The exchange rate (`PUT …/exchange-rate`, ADR-037): unlike the other settings it reaches diners
 * at once, so this section says so instead of "Publish to show this to diners". Each change is
 * kept, newest first, because the diner's disclosure says when the rate was last set.
 */
export function ExchangeRateSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.rate');
  const locale = useLocale();
  const message = useFieldMessage();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const [failure, setFailure] = useState<Failure | null>(null);
  const historyKey = ['exchange-rates', restaurant.id];

  const history = useInfiniteQuery({
    queryKey: historyKey,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const result = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/exchange-rates', {
          params: {
            path: { rid: restaurant.id },
            query: { limit: PAGE_SIZE, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      );
      if (!result.ok) throw new Error('exchange rate history failed');
      return result.data;
    },
    getNextPageParam: (page) => page.nextCursor,
    retry: 1,
  });
  const rates = history.data?.pages.flatMap((page) => page.items) ?? [];

  const setRate = useIdempotentMutation((body: { lbpRate: number }, key) =>
    runApi(() =>
      api.PUT('/v1/restaurants/{rid}/exchange-rate', {
        params: { path: { rid: restaurant.id }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ExchangeRateForm, unknown, { lbpRate: number }>({
    resolver: exchangeRateResolver,
    defaultValues: { lbpRate: '' },
  });
  useUnsavedChanges(isDirty);

  const onSubmit = async (input: { lbpRate: number }) => {
    setFailure(null);
    const result = await setRate(input);
    if (result.ok) {
      onSaved({ ...restaurant, lbpRate: result.data.lbpRate });
      reset({ lbpRate: '' });
      toast({ title: t('saved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: historyKey });
      return;
    }
    if (signedOut(result.failure)) return;
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      if (path === 'lbpRate') setError('lbpRate', { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  };

  return (
    <SettingsSection id="rate" title={t('title')} description={t('description')}>
      <p className="text-body font-semibold">
        <bdi>{t('current', { rate: formatNumber(restaurant.lbpRate, locale) })}</bdi>
      </p>
      <form
        noValidate
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        className="flex flex-col gap-5"
      >
        <FailureAlert failure={failure} />
        <Field label={t('new')} hint={t('newHint')} error={message('lbpRate', errors.lbpRate)}>
          {(wiring) => (
            <Input
              {...wiring}
              inputMode="numeric"
              dir="ltr"
              className="max-w-56"
              autoComplete="off"
              {...register('lbpRate')}
            />
          )}
        </Field>
        <SectionFooter pending={isSubmitting} label={t('save')} note={t('note')} />
      </form>
      <div className="flex flex-col gap-3">
        {history.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : history.isError ? (
          <Alert tone="danger">{t('loadFailed')}</Alert>
        ) : rates.length === 0 ? (
          <p className="text-small text-muted">{t('empty')}</p>
        ) : (
          <Table>
            <TableCaption className="text-start font-semibold text-ink">
              {t('history')}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{t('when')}</TableHead>
                <TableHead className="text-end">{t('rate')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.map((rate) => (
                <TableRow key={rate.id}>
                  <TableCell>
                    <bdi>{formatDateTime(rate.effectiveAt, locale, restaurant.timezone)}</bdi>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    <bdi>{formatNumber(rate.lbpRate, locale)}</bdi>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {history.hasNextPage ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            aria-disabled={history.isFetchingNextPage}
            onClick={() => {
              if (!history.isFetchingNextPage) void history.fetchNextPage();
            }}
          >
            {t('more')}
          </Button>
        ) : null}
      </div>
    </SettingsSection>
  );
}
