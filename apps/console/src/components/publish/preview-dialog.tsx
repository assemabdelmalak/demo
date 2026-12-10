'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import {
  Alert,
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Skeleton,
  useToast,
} from '@radd/ui';

import { refreshPublishing, useCreatePreview } from './use-publish-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure } from '@/lib/auth-errors';
import { formatTime } from '@/lib/numbers';
import { type CreatedPreview, isPreviewLimit, previewUrl } from '@/lib/publish';

/**
 * The Preview button's dialog (P2-T08.b, ADR-041): it makes a link to the draft as it would
 * publish now and offers to open or copy it. A browser blocks a new tab opened after a network
 * answer, so the owner opens the link from here. The link works for an hour, or until cancelled.
 */
export function PreviewDialog({
  open,
  onClose,
  restaurantId,
  snapshotHash,
  timeZone,
  dinerPublicUrl,
}: {
  open: boolean;
  onClose: () => void;
  restaurantId: string;
  snapshotHash: string;
  timeZone: string;
  dinerPublicUrl: string;
}) {
  const t = useTranslations('publish.previewDialog');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreatePreview(restaurantId);
  const [preview, setPreview] = useState<CreatedPreview | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // One link per opening, also when React runs the effect twice in development.
  const started = useRef(false);

  useEffect(() => {
    if (!open) {
      started.current = false;
      return;
    }
    if (started.current) return;
    started.current = true;
    setPreview(null);
    setFailure(null);
    void (async () => {
      const result = await create({ snapshotHash });
      if (result.ok) {
        setPreview(result.data);
        await refreshPublishing(queryClient, restaurantId);
        return;
      }
      if (signedOut(result.failure)) return;
      setFailure(result.failure);
    })();
  }, [open, create, snapshotHash, queryClient, restaurantId, signedOut]);

  const url = preview ? previewUrl(dinerPublicUrl, preview.token) : null;

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: t('copied'), tone: 'success' });
    } catch {
      toast({ title: t('copyFailed'), tone: 'danger' });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>{t('title')}</DialogTitle>
        {preview ? (
          <DialogDescription>
            {t('description', { time: formatTime(preview.expiresAt, locale, timeZone) })}
          </DialogDescription>
        ) : (
          <DialogDescription className="sr-only">{t('title')}</DialogDescription>
        )}
        {url ? (
          <p className="break-all rounded-input border border-line p-3 text-small" dir="ltr">
            <span className="sr-only">{t('linkLabel')}: </span>
            {url}
          </p>
        ) : failure ? null : (
          <Skeleton className="h-12 w-full" />
        )}
        {failure && isPreviewLimit(failure) ? <Alert tone="danger">{t('limit')}</Alert> : null}
        {failure && !isPreviewLimit(failure) ? <FailureAlert failure={failure} /> : null}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          {url ? (
            <>
              <Button type="button" variant="secondary" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                {t('copy')}
              </Button>
              <a
                className={buttonVariants({ variant: 'primary' })}
                href={url}
                target="_blank"
                rel="noreferrer noopener"
              >
                <ExternalLink aria-hidden="true" />
                {t('open')}
              </a>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
