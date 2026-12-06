'use client';

import { X } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  Toast,
  ToastClose,
  ToastDescription,
  type ToastProps,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from './toast.js';

export interface ToastOptions {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastProps['tone'];
  /** Milliseconds; Radix pauses the timer while the toast is hovered or focused. */
  duration?: number;
}

interface ShownToast extends ToastOptions {
  id: number;
}

interface ToastApi {
  /** Shows a short message, e.g. "Saved". Errors that need an answer belong in the form instead. */
  toast: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** At most this many at once; older ones go first, so a burst of saves cannot cover the screen. */
const MAX_TOASTS = 3;

export interface ToasterProps {
  children: ReactNode;
  /** Name of the notifications region (Radix default: "Notifications"), in the page's language. */
  label: string;
  /** Accessible name of each toast's close button, in the page's language. */
  closeLabel: string;
}

/**
 * Mounts the toast region once for the app and hands `useToast()` to everything inside. Radix
 * announces each toast through a live region and lets F8 move focus to it (UX §9).
 */
export function Toaster({ children, label, closeLabel }: ToasterProps) {
  const [toasts, setToasts] = useState<ShownToast[]>([]);
  const nextId = useRef(0);

  const toast = useCallback((options: ToastOptions) => {
    nextId.current += 1;
    const id = nextId.current;
    setToasts((current) => [...current, { ...options, id }].slice(-MAX_TOASTS));
  }, []);
  const api = useMemo(() => ({ toast }), [toast]);

  // No exit animation, so a closed toast can leave the list at once.
  const close = (id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  };

  return (
    <ToastContext.Provider value={api}>
      <ToastProvider label={label} swipeDirection="down">
        {children}
        {toasts.map(({ id, title, description, tone, duration }) => (
          <Toast
            key={id}
            open
            tone={tone ?? 'neutral'}
            {...(duration === undefined ? {} : { duration })}
            onOpenChange={(next) => {
              if (!next) close(id);
            }}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <ToastTitle>{title}</ToastTitle>
              {description ? <ToastDescription>{description}</ToastDescription> : null}
            </div>
            <ToastClose className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-button text-muted hover:bg-line/40 hover:text-ink">
              <X aria-hidden="true" className="size-5" />
              <span className="sr-only">{closeLabel}</span>
            </ToastClose>
          </Toast>
        ))}
        <ToastViewport />
      </ToastProvider>
    </ToastContext.Provider>
  );
}

/** The app's toasts; throws outside a `Toaster`, so a missing provider fails loudly in tests. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <Toaster>');
  return api;
}
