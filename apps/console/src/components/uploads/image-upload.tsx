'use client';

import { Camera, ImageIcon, Trash2, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type DragEvent, useId, useRef, useState } from 'react';

import { ASSET_UPLOAD_RULES, type AssetView, type ImageView } from '@radd/shared';
import { Alert, Button, cn } from '@radd/ui';

import { AssetPicture } from './asset-picture';
import { useUpload } from './use-upload';

import { formatNumber } from '@/lib/numbers';
import { IMAGE_ACCEPT, uploadProblemKey } from '@/lib/uploads';

const MAX_MB = ASSET_UPLOAD_RULES.image.maxBytes / (1024 * 1024);

/**
 * Choosing an image (P2-T02.c): a frame that shows the current image, or the chosen file while it
 * uploads and is prepared; buttons to choose a file or, on a phone, take a photo; and dropping a
 * file on the frame. When the worker has made the image `ready`, `onUploaded` attaches it. The
 * same component serves the logo, the cover and, from P2-T04, a dish's photo.
 */
export function ImageUpload({
  label,
  hint,
  emptyText,
  alt,
  image,
  aspect,
  sizes,
  onUploaded,
  onRemove,
  disabled = false,
}: {
  label: string;
  hint: string;
  /** Said in the frame when there is no image yet. */
  emptyText: string;
  /** Describes the image for screen readers once it is shown. */
  alt: string;
  image: ImageView | null;
  aspect: 'square' | 'wide';
  /** The frame's width on screen, for the browser's choice of size (`<img sizes>`). */
  sizes: string;
  onUploaded: (asset: AssetView) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  /** While the caller saves, nothing else may start. */
  disabled?: boolean;
}) {
  const t = useTranslations('upload');
  const locale = useLocale();
  const id = useId();
  const chooser = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { state, start, retry, dismiss } = useUpload({ kind: 'image', onReady: onUploaded });
  const busy = disabled || state.status === 'working';

  const pick = (input: HTMLInputElement | null) => {
    const file = input?.files?.[0];
    // Cleared, so choosing the same file again (after a failure) is noticed.
    if (input) input.value = '';
    if (file) void start(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !busy) void start(file);
  };

  const problem = state.status === 'failed' ? uploadProblemKey(state.problem) : null;
  const percent =
    state.status === 'working' && state.stage.stage === 'uploading'
      ? Math.round(state.stage.fraction * 100)
      : null;

  return (
    <div className="flex flex-col gap-3" role="group" aria-labelledby={`${id}-label`}>
      <div className="flex flex-col gap-0.5">
        <p id={`${id}-label`} className="text-small font-semibold">
          {label}
        </p>
        <p id={`${id}-hint`} className="text-caption text-muted">
          {hint}
        </p>
      </div>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          'relative flex items-center justify-center overflow-hidden rounded-input border border-dashed border-line bg-surface',
          aspect === 'square' ? 'aspect-square w-40' : 'aspect-video w-full',
          dragging && 'border-primary bg-primary/5',
        )}
      >
        {state.status === 'working' ? (
          // The chosen file, straight from the device, until the processed one replaces it.
          // eslint-disable-next-line @next/next/no-img-element -- a local file (blob URL), nothing to optimise
          <img src={state.preview} alt="" className="size-full object-cover opacity-60" />
        ) : image ? (
          <AssetPicture image={image} alt={alt} sizes={sizes} className="size-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1 p-3 text-center text-caption text-muted">
            <ImageIcon aria-hidden className="size-6" />
            <span>{dragging ? t('dropActive') : emptyText}</span>
          </div>
        )}
      </div>

      <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
        {state.status === 'working' ? (
          <>
            <p className="text-small">
              {percent === null
                ? t('processing')
                : t('uploading', { percent: formatNumber(percent, locale) })}
            </p>
            <div
              role="progressbar"
              aria-label={t('progressLabel')}
              aria-valuemin={0}
              aria-valuemax={100}
              {...(percent === null ? {} : { 'aria-valuenow': percent })}
              className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-line"
            >
              <div
                className={cn(
                  'h-full rounded-full bg-primary transition-[width]',
                  percent === null && 'w-1/3 animate-pulse',
                )}
                style={percent === null ? undefined : { width: `${String(percent)}%` }}
              />
            </div>
          </>
        ) : null}
        {problem ? (
          <Alert tone="danger">
            <div className="flex flex-col gap-2">
              <p>{t(`problem.${problem}`, { limit: formatNumber(MAX_MB, locale) })}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={retry}>
                  {problem === 'slow' ? t('checkAgain') : t('retry')}
                </Button>
                <Button size="sm" variant="ghost" onClick={dismiss}>
                  {t('dismiss')}
                </Button>
              </div>
            </div>
          </Alert>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={busy}
          aria-describedby={`${id}-hint`}
          onClick={() => chooser.current?.click()}
        >
          <Upload aria-hidden />
          {image ? t('replace') : t('choose')}
        </Button>
        {/* Only where there is a camera to point: a phone or tablet. */}
        <Button
          variant="secondary"
          disabled={busy}
          className="hidden pointer-coarse:inline-flex"
          onClick={() => camera.current?.click()}
        >
          <Camera aria-hidden />
          {t('camera')}
        </Button>
        {image && onRemove ? (
          <Button variant="ghost" disabled={busy} onClick={() => void onRemove()}>
            <Trash2 aria-hidden />
            {t('remove')}
          </Button>
        ) : null}
      </div>
      <p className="text-caption text-muted">
        {t('dropHint', { limit: formatNumber(MAX_MB, locale) })}
      </p>

      <input
        ref={chooser}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        data-upload="choose"
        onChange={(event) => {
          pick(event.currentTarget);
        }}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-upload="camera"
        onChange={(event) => {
          pick(event.currentTarget);
        }}
      />
    </div>
  );
}
