import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { Button, buttonVariants, Input, Label } from '@radd/ui';

import { FIRST_REPORT_DAY, neighbourDays, reportHref } from '@/lib/daily-report';

/**
 * Which day the report shows, and its file (P5-T05.b). The date is a plain form with a button of its
 * own rather than a page that changes while a date is being typed (WCAG 3.2.2); the days beside it
 * are links. The file is a plain link too: the API saves it under a name of its own.
 */
export function ReportDayBar({
  path,
  day,
  latest,
  csvUrl,
}: {
  path: string;
  day: string;
  latest: string;
  csvUrl: string;
}) {
  const t = useTranslations('reports');
  const { before, after } = neighbourDays(day, latest);
  const linkClass = buttonVariants({ size: 'sm', variant: 'secondary' });
  return (
    <div className="flex flex-wrap items-end gap-3">
      {/* A new form for each day: a date typed but not sent does not stay when a link is followed. */}
      <form key={day} action={path} method="get" className="flex items-end gap-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="report-date">{t('day')}</Label>
          <Input
            id="report-date"
            name="date"
            type="date"
            required
            min={FIRST_REPORT_DAY}
            max={latest}
            defaultValue={day}
            data-testid="report-date"
          />
        </div>
        <Button type="submit" data-testid="report-show">
          {t('show')}
        </Button>
      </form>
      <nav aria-label={t('otherDays')} className="flex flex-wrap gap-2">
        {before ? (
          <Link
            href={reportHref(path, before, latest)}
            data-testid="report-before"
            className={linkClass}
          >
            {t('before')}
          </Link>
        ) : null}
        {after ? (
          <Link
            href={reportHref(path, after, latest)}
            data-testid="report-after"
            className={linkClass}
          >
            {t('after')}
          </Link>
        ) : null}
      </nav>
      <a href={csvUrl} data-testid="report-csv" className={linkClass}>
        {t('download')}
      </a>
    </div>
  );
}
