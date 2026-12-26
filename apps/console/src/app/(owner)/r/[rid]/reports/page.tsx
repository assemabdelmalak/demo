import { getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';
import { businessDayOf } from '@radd/shared';

import { DailyReportFigures } from '@/components/reports/daily-report-figures';
import { ReportDayBar } from '@/components/reports/report-day-bar';
import { reportCsvUrl, reportDay } from '@/lib/daily-report';
import { pageMetadata } from '@/lib/metadata';
import { firstParam, restaurantPath } from '@/lib/navigation';
import { loadDailyReport } from '@/lib/reports.server';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('reports.title');

/**
 * **Reports → Daily** (P5-T05.b, ADR-074): what the tables that closed in one business day brought
 * in, for owners and managers (`reports.read`, which the API checks). Rendered on the server and
 * read afresh at every visit; the day is in the address, so it can be kept and sent.
 */
export default async function ReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ rid: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { rid } = await params;
  const restaurant = await requireRestaurant(rid);
  const latest = businessDayOf(new Date(), restaurant.timezone);
  const day = reportDay(firstParam((await searchParams).date), latest);
  const [report, t] = await Promise.all([
    loadDailyReport(restaurant.id, day),
    getTranslations('reports'),
  ]);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('title')}</h1>
        <p className="text-body text-muted">{t('intro')}</p>
      </header>
      <ReportDayBar
        path={restaurantPath(restaurant.id, 'reports')}
        day={day}
        latest={latest}
        csvUrl={reportCsvUrl({
          apiUrl: loadPublicEnv('console').NEXT_PUBLIC_API_URL,
          restaurantId: restaurant.id,
          day,
        })}
      />
      <DailyReportFigures report={report} isLatest={day === latest} />
    </div>
  );
}
