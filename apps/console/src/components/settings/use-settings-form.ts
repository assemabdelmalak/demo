'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  type DefaultValues,
  type FieldValues,
  type Path,
  type Resolver,
  useForm,
} from 'react-hook-form';

import { type components } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';
import { useToast } from '@radd/ui';

import { useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { type Failure, type Result, runApi } from '@/lib/auth-errors';
import { signInHref } from '@/lib/navigation';
import { type RestaurantDetail, serverFieldErrors } from '@/lib/restaurant-settings';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

type UpdateRestaurantBody = components['schemas']['UpdateRestaurantDto'];

/** `PATCH /restaurants/{rid}` with one key per attempt (ADR-046). */
export function useRestaurantUpdate(
  restaurantId: string,
): (body: UpdateRestaurantBody) => Promise<Result<RestaurantDetail>> {
  const api = useApiClient();
  return useIdempotentMutation((body: UpdateRestaurantBody, key) =>
    runApi(() =>
      api.PATCH('/v1/restaurants/{rid}', {
        params: { path: { rid: restaurantId }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

/** Sends the visitor to sign in when the API says they are signed out; true if it did. */
export function useSignedOutRedirect(): (failure: Failure) => boolean {
  const router = useRouter();
  const pathname = usePathname();
  return (failure) => {
    if (failure.kind !== 'code' || failure.code !== 'UNAUTHENTICATED') return false;
    router.replace(signInHref(pathname));
    return true;
  };
}

export interface SettingsFormOptions<F extends FieldValues, O> {
  restaurant: RestaurantDetail;
  toForm: (restaurant: RestaurantDetail) => F;
  resolver: Resolver<F, unknown, O>;
  /** Called with the restaurant as saved, so every section shows the same values. */
  onSaved: (restaurant: RestaurantDetail) => void;
  /** Moves an API field path to the form field that shows it. */
  mapPath?: (path: string) => string;
  /** Runs once the form is valid; false stops the save (a confirmation the owner declined). */
  beforeSave?: (input: O) => boolean | Promise<boolean>;
}

/**
 * One section's form: values from the restaurant, checked by the shared schema, saved with
 * `PATCH` (only this section's fields), then reset to what the API stored. A refused field is
 * marked where it is shown; anything else is said above the form.
 */
export function useSettingsForm<F extends FieldValues, O extends UpdateRestaurantBody>({
  restaurant,
  toForm,
  resolver,
  onSaved,
  mapPath,
  beforeSave,
}: SettingsFormOptions<F, O>) {
  const t = useTranslations('settings');
  const { toast } = useToast();
  const router = useRouter();
  const signedOut = useSignedOutRedirect();
  const save = useRestaurantUpdate(restaurant.id);
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<F, unknown, O>({
    resolver,
    defaultValues: toForm(restaurant) as DefaultValues<F>,
  });
  useUnsavedChanges(form.formState.isDirty);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    if (beforeSave && !(await beforeSave(input))) return;
    const result = await save(input);
    if (result.ok) {
      onSaved(result.data);
      form.reset(toForm(result.data));
      toast({ title: t('saved'), tone: 'success' });
      // The shell shows the restaurant's name, which this save may have changed.
      router.refresh();
      return;
    }
    if (signedOut(result.failure)) return;
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure, mapPath))) {
      form.setError(path as Path<F>, { type }, { shouldFocus: true });
    }
    // A taken address is said at its field; anything else above the form.
    const slugTaken = result.failure.kind === 'code' && result.failure.code === 'SLUG_TAKEN';
    if (!slugTaken) setFailure(result.failure);
  });

  return { form, failure, submit };
}
