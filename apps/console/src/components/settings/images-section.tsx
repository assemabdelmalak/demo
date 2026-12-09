'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useToast } from '@radd/ui';

import { SettingsSection } from './settings-section';
import { useRestaurantUpdate, useSignedOutRedirect } from './use-settings-form';

import { FailureAlert } from '@/components/auth/form-messages';
import { ImageUpload } from '@/components/uploads/image-upload';
import { type Failure } from '@/lib/auth-errors';
import { type RestaurantDetail } from '@/lib/restaurant-settings';

type ImageField = 'logoAssetId' | 'coverAssetId';

/**
 * The logo and the cover photo (P2-T02.c). Unlike the other sections there is no Save button: an
 * image is attached as soon as it is ready, and removed at once, since either is undone by
 * choosing again. Diners see the change at the next publish, like every setting (ADR-037).
 */
export function ImagesSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings');
  const { toast } = useToast();
  const router = useRouter();
  const signedOut = useSignedOutRedirect();
  const save = useRestaurantUpdate(restaurant.id);
  const [saving, setSaving] = useState<ImageField | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const attach = async (field: ImageField, assetId: string | null) => {
    setSaving(field);
    setFailure(null);
    const result = await save({ [field]: assetId });
    setSaving(null);
    if (result.ok) {
      onSaved(result.data);
      toast({ title: t(assetId ? 'saved' : 'images.removed'), tone: 'success' });
      router.refresh();
      return;
    }
    if (!signedOut(result.failure)) setFailure(result.failure);
  };

  return (
    <SettingsSection id="images" title={t('images.title')} description={t('images.description')}>
      <FailureAlert failure={failure} />
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <div className="sm:w-44 sm:shrink-0">
          <ImageUpload
            label={t('images.logo')}
            hint={t('images.logoHint')}
            emptyText={t('images.logoEmpty')}
            alt={t('images.logoAlt')}
            image={restaurant.logo}
            aspect="square"
            sizes="160px"
            disabled={saving !== null}
            onUploaded={(asset) => attach('logoAssetId', asset.id)}
            onRemove={() => attach('logoAssetId', null)}
          />
        </div>
        <div className="min-w-0 flex-1">
          <ImageUpload
            label={t('images.cover')}
            hint={t('images.coverHint')}
            emptyText={t('images.coverEmpty')}
            alt={t('images.coverAlt')}
            image={restaurant.cover}
            aspect="wide"
            sizes="(min-width: 768px) 480px, 100vw"
            disabled={saving !== null}
            onUploaded={(asset) => attach('coverAssetId', asset.id)}
            onRemove={() => attach('coverAssetId', null)}
          />
        </div>
      </div>
    </SettingsSection>
  );
}
