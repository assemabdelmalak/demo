'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Alert,
  Button,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Skeleton,
  useToast,
} from '@radd/ui';

import {
  refreshPublishing,
  useCancelPreview,
  useMembers,
  useMenuVersions,
  usePreviewLinks,
} from './use-publish-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure } from '@/lib/auth-errors';
import { formatDateTime, formatTime } from '@/lib/numbers';
import { memberName } from '@/lib/publish';

/**
 * Versions and links (P2-T08.b, ADR-041): every published version, newest first, the live one
 * marked; and the open preview links, each of which can be cancelled at once (the owner's
 * decision). Tokens are never listed: a link is shown only once, when it is made.
 */
export function PublishingSheet({
  open,
  onClose,
  restaurantId,
  timeZone,
}: {
  open: boolean;
  onClose: () => void;
  restaurantId: string;
  timeZone: string;
}) {
  const t = useTranslations('publish.sheet');
  const locale = useLocale();
  const versions = useMenuVersions(restaurantId, open);
  const links = usePreviewLinks(restaurantId, open);
  const members = useMembers(open);
  const who = (userId: string) => {
    const name = memberName(members.data ?? [], userId);
    return name ? t('by', { name }) : members.data ? t('byFormer') : '';
  };
  const items = versions.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent side="end">
        <SheetTitle>{t('title')}</SheetTitle>
        <SheetDescription>{t('description')}</SheetDescription>

        <section className="flex flex-col gap-2" aria-labelledby="preview-links-title">
          <h3 id="preview-links-title" className="text-body font-semibold">
            {t('linksTitle')}
          </h3>
          <p className="text-small text-muted">{t('linksHint')}</p>
          {links.isPending ? <Skeleton className="h-16 w-full" /> : null}
          {links.isError ? <Alert tone="danger">{t('loadFailed')}</Alert> : null}
          {links.data?.length === 0 ? (
            <p className="text-small text-muted">{t('linksEmpty')}</p>
          ) : null}
          {links.data && links.data.length > 0 ? (
            <ul className="flex flex-col divide-y divide-line">
              {links.data.map((link) => (
                <PreviewLinkRow
                  key={link.id}
                  restaurantId={restaurantId}
                  id={link.id}
                  made={formatDateTime(link.createdAt, locale, timeZone)}
                  ends={formatTime(link.expiresAt, locale, timeZone)}
                  by={who(link.createdByUserId)}
                />
              ))}
            </ul>
          ) : null}
        </section>

        <section className="flex flex-col gap-2" aria-labelledby="menu-versions-title">
          <h3 id="menu-versions-title" className="text-body font-semibold">
            {t('versionsTitle')}
          </h3>
          {versions.isPending ? <Skeleton className="h-16 w-full" /> : null}
          {versions.isError ? <Alert tone="danger">{t('loadFailed')}</Alert> : null}
          {versions.isSuccess && items.length === 0 ? (
            <p className="text-small text-muted">{t('versionsEmpty')}</p>
          ) : null}
          {items.length > 0 ? (
            <ol className="flex flex-col divide-y divide-line">
              {items.map((version) => (
                <li key={version.id} className="flex flex-col gap-1 py-3">
                  <p className="flex flex-wrap items-center gap-2 text-body font-semibold">
                    {t('version', { version: version.version })}
                    {version.current ? (
                      <span className="rounded-chip bg-primary px-2 text-small text-on-primary">
                        {t('live')}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-small text-muted">
                    {t('publishedOn', {
                      date: formatDateTime(version.publishedAt, locale, timeZone),
                    })}{' '}
                    {who(version.publishedByUserId)}
                  </p>
                  <p className="text-small text-muted">
                    {t('dishes', { count: version.stats.items })}
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
          {versions.hasNextPage ? (
            <Button
              type="button"
              variant="secondary"
              disabled={versions.isFetchingNextPage}
              onClick={() => void versions.fetchNextPage()}
            >
              {t('more')}
            </Button>
          ) : null}
        </section>

        <SheetClose asChild>
          <Button type="button" variant="secondary">
            {t('close')}
          </Button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}

function PreviewLinkRow({
  restaurantId,
  id,
  made,
  ends,
  by,
}: {
  restaurantId: string;
  id: string;
  made: string;
  ends: string;
  by: string;
}) {
  const t = useTranslations('publish.sheet');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const cancel = useCancelPreview(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const submit = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await cancel(id);
    setPending(false);
    if (result.ok) {
      toast({ title: t('cancelled'), tone: 'success' });
      await refreshPublishing(queryClient, restaurantId);
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <span className="text-small">{t('linkMade', { date: made, by })}</span>
          <span className="text-small text-muted">{t('linkEnds', { time: ends })}</span>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={t('cancelLinkLabel', { date: made })}
          aria-disabled={pending}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={() => void submit()}
        >
          {t('cancelLink')}
        </Button>
      </div>
      <FailureAlert failure={failure} />
    </li>
  );
}
