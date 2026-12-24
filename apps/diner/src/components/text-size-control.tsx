'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';

import { cn } from '@radd/ui';

import {
  DEFAULT_TEXT_SIZE,
  isTextSize,
  TEXT_SIZE_ATTRIBUTE,
  TEXT_SIZES,
  type TextSize,
  writeTextSize,
} from '@/lib/text-size';

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentSize(): TextSize {
  const value = document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE);
  return isTextSize(value) ? value : DEFAULT_TEXT_SIZE;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function choose(size: TextSize): void {
  document.documentElement.setAttribute(TEXT_SIZE_ATTRIBUTE, size);
  writeTextSize(storage(), size);
  for (const listener of listeners) listener();
}

/**
 * The text size control in the menu header (UX §9, ADR-058): a small "Aa" button that opens
 * A / A+ / A++ under it (on Arabic pages "أ" and أ / أ+ / أ++, written right to left). The choice applies at once to the whole diner and is kept on the phone.
 * Escape, a tap elsewhere or moving focus away closes it; Escape gives focus back to the button.
 * Hidden when JavaScript is off (`globals.css`), since nothing could keep the choice.
 */
export function TextSizeControl({ className }: { className?: string }) {
  const t = useTranslations('textSize');
  const size = useSyncExternalStore(subscribe, currentSize, () => DEFAULT_TEXT_SIZE);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!open || !element) return;
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) setOpen(false);
    };
    const focusLeft = (event: FocusEvent) => {
      if (!element.contains(event.relatedTarget as Node | null)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      if (element.contains(document.activeElement)) trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    element.addEventListener('focusout', focusLeft);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      element.removeEventListener('focusout', focusLeft);
    };
  }, [open]);

  return (
    <div ref={root} className="relative" data-text-size-control>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen((was) => !was);
        }}
        className={cn(
          'min-h-11 min-w-11 rounded-chip border border-line px-3 text-small font-semibold text-ink',
          className,
        )}
      >
        {/* The page's own letters, in its own direction: "Aa" in English, "أ" in Arabic. */}
        <span aria-hidden="true">{t('button')}</span>
        <span className="sr-only">{t('label')}</span>
      </button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label={t('label')}
          className="absolute end-0 top-full z-20 mt-2 flex gap-1 rounded-button border border-line bg-surface p-1 shadow-lg"
          data-testid="text-size-options"
        >
          {TEXT_SIZES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={size === option}
              onClick={() => {
                choose(option);
              }}
              className={cn(
                'min-h-11 min-w-11 rounded-chip px-3 font-semibold',
                size === option ? 'bg-primary text-on-primary' : 'text-ink',
              )}
            >
              {/* Short visible label at a fixed size, full name for screen readers (WCAG 2.5.3). */}
              <span aria-hidden="true" className={OPTION_FACE[option]}>
                {t(`short.${option}`)}
              </span>
              <span className="sr-only">{t(`name.${option}`)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Each option's letter shows the size it gives, at the normal scale, so the row stays put. */
const OPTION_FACE: Readonly<Record<TextSize, string>> = {
  base: 'text-[15px]',
  large: 'text-[17px]',
  largest: 'text-[19px]',
};
