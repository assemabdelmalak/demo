import { type ReactNode } from 'react';

import { ThemeProvider } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';

/** A short page of plain text linked from the menu's footer: the allergen notice, privacy. */
export function NoticePage({
  title,
  paragraphs,
  testId,
}: {
  title: string;
  paragraphs: readonly ReactNode[];
  testId: string;
}) {
  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex justify-end px-4 py-3">
        <LanguageSwitch />
      </header>
      <main className="mx-auto flex max-w-md flex-col gap-4 px-4 pb-10 pt-4" data-testid={testId}>
        <h1 className="text-title font-semibold">{title}</h1>
        {paragraphs.map((paragraph, index) => (
          <p key={index} className="text-body">
            {paragraph}
          </p>
        ))}
      </main>
    </ThemeProvider>
  );
}
