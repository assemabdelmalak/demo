import { type ReactNode } from 'react';

import { ThemeProvider } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';

/** A page with one message for the diner: a code that no longer works, a menu not available. */
export function MenuMessage({
  title,
  body,
  children,
  testId,
}: {
  title: string;
  body: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex justify-end px-4 py-3">
        <LanguageSwitch />
      </header>
      <main
        className="mx-auto flex max-w-md flex-col justify-center gap-4 px-4 pt-16"
        data-testid={testId}
      >
        <h1 className="text-title font-semibold">{title}</h1>
        <p className="text-body text-muted">{body}</p>
        {children}
      </main>
    </ThemeProvider>
  );
}
